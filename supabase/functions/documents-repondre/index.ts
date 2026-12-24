// ============================================================================
// documents-repondre — « Demander à la documentation » (POC sur l'Invicta)
// ============================================================================
// Spec : docs/superpowers/specs/2026-12-04-recyclage-arpet-ged-design.md § 6.
// Plan : docs/superpowers/plans/2026-12-04-interroger-documentation-tranche-1.md (tâche 6).
// verify_jwt = true + requireOrgMembership + Entretiens et option IA (fonction `documentation`) + user_can(documents, view).
//
// Corps : { org_id, action, … }. Réponse HTTP 200 { data, error } où `error` est un code de CODES_QUESTION
// (src/lib/documents/reponseQuestion.js) ; 500 seulement pour l'inattendu.
//   etat       { client_id? }                              → { estimation, appareils?: [{ id, libelle, documents, prets }] }
//   preparer   { client_id }                               → { demandes }
//   demander   { question, client_id? | equipment_model_id? } → { question_id, reponse, par_mots_seulement }
//   historique { client_id?, portee? }                     → { questions }
//   signaler   { question_id, commentaire? }               → { ok: true }
//
// Ordre de `demander`, qui ne se discute pas : appartenance, modules, droits → recherche partagée (au jeton de la
// personne) → appareils des documents trouvés → fiche du client (au jeton, colonnes de COLONNES_CONTEXTE seulement)
// → décision d'appel → crédits réservés → modèle → vérification → règlement → rangement.
//
// Ce que ce POC relâche (spec § 7), pour une entreprise où le module est ouvert : ce que l'application sait du
// client part au modèle, et le texte demandé n'est pas contrôlé contre le nom du client. Ce qui ne part JAMAIS :
// son identité et ses coordonnées, un prix d'achat, une marge, une note interne.
// Le texte demandé et le texte rendu ne sont ni journalisés ni rangés ailleurs que dans majordhome.documents_questions.

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requireOrgMembership, jsonResponse, buildCorsHeaders, sanitizeError } from "../_shared/auth.ts";
import { iaOuverte } from "../_shared/modules.js";
import { USAGES, coutUsd } from "../_shared/ia/credits.js";
import { annulerCredits, appelerClaude, iaConfiguree, reglerCredits, reserverCredits } from "../_shared/ia.ts";
import { MODELE_VECTEURS_ACTIF } from "../_shared/documents/reglages.js";
import { rechercherPassages, type LigneRecherche } from "../_shared/documents/recherche.ts";
import {
  ELARGISSEMENT, MAX_TOKENS_QUESTION, OUTIL_REPONSE_QUESTION, PASSAGES_MAX, construireConsigneQuestion, creditsMaxQuestion, phraseAppareils,
  decisionAppel, documentsAElargir, elargirPassages, reponseAGarder, reponseSansModele, validerDemande,
  verifierReponseQuestion,
} from "../_shared/documents/reponseQuestion.js";
import { COLONNES_CONTEXTE, DEVIS_MAX, INTERVENTIONS_MAX, construireContexteClient } from "../_shared/documents/contexteClient.js";
import { MAILLAGE, accrochesDeLaQuestion, fusionnerMaillage } from "../_shared/documents/accrochesQuestion.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["etat", "preparer", "demander", "historique", "signaler"]);
const COUCHES = ["commune", "entreprise", "dossier"];
const HISTORIQUE_MAX = 30;
const APPAREILS_LUS_MAX = 50;
const LIGNES_LUES_MAX = 400;
const COLONNES_HISTORIQUE = "id, created_by, created_by_name, client_id, equipment_model_id, question, reponse, rien_trouve, signalee_at, signalement, created_at";

type Ligne = Record<string, unknown>;
type Client = { id: string; project_id: string | null };
type Params = { orgId: string; question: string; clientId: string | null; equipmentModelId: string | null; genre: string | null };

const codeDe = (e: unknown): string | null =>
  e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null;
/** Identifiant facultatif du corps : null s'il est absent, "" s'il est mal formé. */
const uuidFacultatif = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : (typeof v === "string" && UUID.test(v) ? v : ""));
const texte = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

Deno.serve(async (req) => {
  const cors = buildCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405, req);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { body = {}; }
  const orgId = typeof body.org_id === "string" ? body.org_id : "";
  const action = typeof body.action === "string" ? body.action : "";
  if (!UUID.test(orgId)) return jsonResponse({ error: "org_id requis" }, 400, req);

  const auth = await requireOrgMembership(req, { orgId });
  if (!auth.ok) return auth.response;
  const admin = auth.supabase; // service_role : RPC de service et réglages de l'organisation seulement
  const userId = auth.userId;

  const ok = (data: unknown) => jsonResponse({ data, error: null }, 200, req);
  const refus = (code: string, data: unknown = null) => jsonResponse({ data, error: code }, 200, req);

  try {
    if (!ACTIONS.has(action)) return refus("action_inconnue");

    // Offre (Baikal), fermée par défaut : l'option IA ET le module Entretiens, que la documentation améliore.
    const { data: org, error: errOrg } = await admin.schema("core").from("organizations")
      .select("settings").eq("id", orgId).maybeSingle();
    if (errOrg) throw errOrg;
    const settings = ((org?.settings as Record<string, unknown> | null) ?? {});
    if (!iaOuverte(settings, "documentation")) {
      return refus("module_ferme");
    }

    // Tout ce qui se lit sur un client ou sur des passages se lit au jeton de la personne : la base décide.
    const user: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    /** Droit de la grille de l'organisation, au jeton de la personne ; garde positive (une erreur vaut un refus). */
    const droit = async (quoi: { p_resource: string; p_action: string }): Promise<boolean> => {
      const { data, error } = await user.rpc("user_can", { p_org_id: orgId, ...quoi });
      if (error) console.error(`[documents-repondre] user_can en erreur (code ${error.code ?? "inconnu"})`);
      return !error && data === true;
    };
    if (!(await droit({ p_resource: "documents", p_action: "view" }))) return refus("non_autorise");

    /** Le client, lu au jeton de la personne, dans cette organisation. */
    const chargerClient = async (clientId: string): Promise<{ client: Client } | { code: string }> => {
      if (!(await droit({ p_resource: "clients", p_action: "view" }))) return { code: "non_autorise" };
      const { data, error } = await user.from("majordhome_clients").select("id, project_id")
        .eq("id", clientId).eq("org_id", orgId).maybeSingle();
      if (error) throw error;
      return data ? { client: data as Client } : { code: "client_introuvable" };
    };

    /** Où en est la documentation des appareils du client (RPC de service), avec leur libellé lu au jeton. */
    const etatAppareils = async (client: Client) => {
      const { data: lignes, error } = await admin.rpc("documents_question_etat_client", { p_org_id: orgId, p_client_id: client.id });
      if (error) throw error;
      const etats = (lignes ?? []) as Array<{ equipment_id: string; documents: number; prets: number; sources_en_attente: string[] | null }>;
      const libelles = new Map<string, string>();
      if (client.project_id && etats.length) {
        const { data: eqs, error: errEq } = await user.from("majordhome_equipments").select("id, brand, model, category")
          .eq("project_id", client.project_id).limit(APPAREILS_LUS_MAX);
        if (errEq) console.error(`[documents-repondre] appareils illisibles (code ${errEq.code ?? "inconnu"})`);
        for (const e of (eqs ?? []) as Ligne[]) {
          libelles.set(String(e.id), [texte(e.brand), texte(e.model)].filter(Boolean).join(" ") || texte(e.category) || "Appareil");
        }
      }
      return etats.map((e) => ({
        id: e.equipment_id, libelle: libelles.get(e.equipment_id) ?? "Appareil",
        documents: Number(e.documents ?? 0), prets: Number(e.prets ?? 0), enAttente: e.sources_en_attente ?? [],
      }));
    };

    /** Range une demande et ce qui a été rendu ; un échec est journalisé (code seul) et rend null. */
    const ranger = async (p: Params, rendu: unknown, rienTrouve: boolean, details: Record<string, unknown>, usageId: string | null): Promise<string | null> => {
      const { data, error } = await admin.rpc("documents_question_ranger", {
        p_org_id: orgId, p_user_id: userId, p_client_id: p.clientId, p_equipment_model_id: p.equipmentModelId,
        p_question: p.question, p_reponse: rendu, p_rien_trouve: rienTrouve, p_details: details, p_ia_usage_id: usageId,
      });
      if (error) {
        console.error(`[documents-repondre] rangement impossible (code ${error.code ?? "inconnu"})`);
        return null;
      }
      return typeof data === "string" ? data : null;
    };

    // ---------------------------------------------------------------- etat
    if (action === "etat") {
      const estimation = USAGES.question_documents.estimation;
      const clientId = uuidFacultatif(body.client_id);
      if (clientId === "") return refus("identifiant_invalide");
      if (!clientId) return ok({ estimation });
      const c = await chargerClient(clientId);
      if ("code" in c) return refus(c.code);
      const appareils = await etatAppareils(c.client);
      return ok({ estimation, appareils: appareils.map(({ id, libelle, documents, prets }) => ({ id, libelle, documents, prets })) });
    }

    // ---------------------------------------------------------------- preparer
    if (action === "preparer") {
      const clientId = uuidFacultatif(body.client_id);
      if (!clientId) return refus("identifiant_invalide");
      const c = await chargerClient(clientId);
      if ("code" in c) return refus(c.code);
      const sources = [...new Set((await etatAppareils(c.client)).flatMap((a) => a.enAttente))];
      if (!sources.length) return ok({ demandes: 0 });
      const { data: enFile, error } = await admin.rpc("rag_document_prioriser", { p_org_id: orgId, p_source_ids: sources });
      if (error) throw error;
      return ok({ demandes: Number(enFile ?? 0) });
    }

    // ---------------------------------------------------------------- historique (au jeton : la RLS décide)
    if (action === "historique") {
      const toutes = body.portee === "toutes";
      if (toutes && auth.membershipRole !== "org_admin") return refus("non_autorise");
      const clientId = uuidFacultatif(body.client_id);
      if (clientId === "") return refus("identifiant_invalide");
      let lecture = user.from("majordhome_documents_questions").select(COLONNES_HISTORIQUE).eq("org_id", orgId);
      if (clientId) lecture = lecture.eq("client_id", clientId);
      else if (!toutes) lecture = lecture.eq("created_by", userId);
      if (toutes) lecture = lecture.order("signalee_at", { ascending: false, nullsFirst: false });
      const { data: lignes, error } = await lecture.order("created_at", { ascending: false }).limit(HISTORIQUE_MAX);
      if (error) throw error;
      return ok({ questions: lignes ?? [] });
    }

    // ---------------------------------------------------------------- signaler
    if (action === "signaler") {
      const questionId = uuidFacultatif(body.question_id);
      if (!questionId) return refus("identifiant_invalide");
      // La personne doit pouvoir lire ce qu'elle signale (au jeton) ; l'écriture passe par la RPC de service.
      const { data: vue, error: errVue } = await user.from("majordhome_documents_questions").select("id")
        .eq("id", questionId).eq("org_id", orgId).maybeSingle();
      if (errVue) throw errVue;
      if (!vue) return refus("question_introuvable");
      const commentaire = typeof body.commentaire === "string" ? body.commentaire.slice(0, 1000) : null;
      const { data: fait, error } = await admin.rpc("documents_question_signaler", {
        p_org_id: orgId, p_id: questionId, p_user_id: userId, p_commentaire: commentaire,
      });
      if (error) throw error;
      if (fait !== true) return refus("question_introuvable");
      return ok({ ok: true });
    }

    // ---------------------------------------------------------------- demander
    const valide = validerDemande(body);
    if (!valide.ok) return refus(valide.code);
    const p: Params = valide.params;
    let client: Client | null = null;
    if (p.clientId) {
      const c = await chargerClient(p.clientId);
      if ("code" in c) return refus(c.code);
      client = c.client;
    }

    // 2. Recherche : une seule définition, au jeton de la personne. Une panne n'est jamais « rien trouvé ».
    const r = await rechercherPassages(user, {
      orgId, question: p.question, couches: COUCHES, clientId: p.clientId, equipmentModelId: p.equipmentModelId, nombre: PASSAGES_MAX, genre: p.genre,
    });
    if (!r.ok) return refus(r.code);
    if (!r.cherche) return refus("recherche_indisponible");
    {
      const { error: errJournal } = await admin.rpc("ia_usage_journaliser", {
        p_org_id: orgId, p_user_id: userId, p_usage: "recherche_documents",
        p_details: {
          cout_usd: r.coutUsd, fournisseur: MODELE_VECTEURS_ACTIF.fournisseur, modele: MODELE_VECTEURS_ACTIF.cle,
          jetons: { entree: r.jetons, sortie: 0, cache_ecriture: 0, cache_lecture: 0 },
          duree_ms: r.dureeMs, code_erreur: r.codeErreur,
        },
      });
      if (errJournal) console.error(`[documents-repondre] journal de la recherche impossible (code ${errJournal.code ?? "inconnu"})`);
    }
    // 2 ter. État des appareils dans la référence commune, au jeton de la personne. Une erreur est journalisée (code seul)
    //        et la réponse continue sans ce bloc : jamais une erreur rendue pour cette lecture.
    let appareils = "";
    {
      const { data: etat, error: errEtat } = await user.rpc("rag_cibles_question", {
        p_org_id: orgId, p_client_id: p.clientId, p_equipment_model_id: p.equipmentModelId,
      });
      if (errEtat) console.error(`[documents-repondre] état des appareils illisible (code ${errEtat.code ?? "inconnu"})`);
      else appareils = phraseAppareils(etat);
    }
    const trouves = [...r.lignes].sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0)).slice(0, PASSAGES_MAX);

    // 2 quater. Maillage (tranche 3, spec 2026-12-05 § 5.6), seulement pour une demande sur un client ou un modèle :
    //        alarmes, concepts et composants de ses appareils (rag_accroches_appareils), ceux que la question nomme
    //        (accrochesDeLaQuestion, sans appel payant), puis les passages qui les portent (rag_passages_mailles :
    //        alarme posée, tous documents ; concept, dans les documents de l'appareil), ajoutés après les trouvés.
    //        Documents de l'appareil = ceux des passages trouvés : la recherche bornée à un client ou un modèle ne rend
    //        que les documents de ses appareils (filtre de rag_rechercher, cibles de la tranche 2 comprises).
    //        Tout au jeton de la personne ; une erreur est journalisée (code seul), la réponse continue sans maillage.
    let avecMaillage: LigneRecherche[] = trouves;
    if (p.clientId || p.equipmentModelId) {
      const { data: accroches, error: errAccroches } = await user.rpc("rag_accroches_appareils", {
        p_org_id: orgId, p_client_id: p.clientId, p_equipment_model_id: p.equipmentModelId,
      });
      if (errAccroches) {
        console.error(`[documents-repondre] accroches des appareils illisibles (code ${errAccroches.code ?? "inconnu"})`);
      } else {
        const nommees = accrochesDeLaQuestion(p.question, accroches);
        if (nommees.alarmes.length || nommees.concepts.length) {
          const { data: mailles, error: errMailles } = await user.rpc("rag_passages_mailles", {
            p_org_id: orgId, p_alarmes: nommees.alarmes, p_concepts: nommees.concepts,
            p_document_ids: [...new Set(trouves.map((l) => l.document_id))],
            p_vecteur: r.vecteur ? JSON.stringify(r.vecteur) : null, p_modele: MODELE_VECTEURS_ACTIF.cle,
            p_par_alarme: MAILLAGE.parAlarme, p_total: MAILLAGE.total,
          });
          if (errMailles) console.error(`[documents-repondre] passages maillés illisibles (code ${errMailles.code ?? "inconnu"})`);
          else avecMaillage = fusionnerMaillage(trouves, (mailles ?? []) as Array<Record<string, unknown>>, { total: MAILLAGE.total });
        }
      }
    }

    // 2 bis. Documents COURTS trouvés lus en entier (liste d'alarmes, procédure courte : elargirPassages). Lecture au
    //        jeton de la personne, la RLS décide ; une lecture en échec laisse les passages trouvés, jamais d'erreur.
    let lignes: LigneRecherche[] = avecMaillage;
    const aElargir = documentsAElargir(avecMaillage);
    if (aElargir.length) {
      const { data: complets, error: errComplets } = await user.rpc("rag_passages_des_documents", {
        p_document_ids: aElargir, p_passages_max: ELARGISSEMENT.passagesDocumentMax,
      });
      if (errComplets) {
        console.error(`[documents-repondre] documents courts illisibles (code ${errComplets.code ?? "inconnu"})`);
      } else {
        type Complet = { passage_id: string; document_id: string; page_debut: number | null; page_fin: number | null; titre_section: string | null; contenu: string };
        const parDocument = new Map<string, Complet[]>();
        for (const c of (complets ?? []) as Complet[]) {
          if (!parDocument.has(c.document_id)) parDocument.set(c.document_id, []);
          parDocument.get(c.document_id)!.push(c);
        }
        lignes = elargirPassages(avecMaillage, parDocument).lignes;
      }
    }

    // 3. À quels appareils appartient chaque document trouvé (par les lignes de l'organisation seulement).
    const appareilsParDocument = new Map<string, string[]>();
    const idsDocuments = [...new Set(lignes.map((l) => l.document_id))];
    if (idsDocuments.length) {
      const { data: liens, error: errLiens } = await admin.rpc("rag_documents_appareils", {
        p_org_id: orgId, p_document_ids: idsDocuments, p_client_id: p.clientId,
      });
      if (errLiens) console.error(`[documents-repondre] appareils des documents illisibles (code ${errLiens.code ?? "inconnu"})`);
      for (const l of (errLiens ? [] : (liens ?? [])) as Array<{ document_id: string; appareil: string }>) {
        if (!appareilsParDocument.has(l.document_id)) appareilsParDocument.set(l.document_id, []);
        appareilsParDocument.get(l.document_id)!.push(l.appareil);
      }
      // Demande bornée à un modèle : ce modèle est nommé en premier (un document peut servir des dizaines de modèles).
      if (p.equipmentModelId) {
        const { data: m, error: errM } = await user.from("majordhome_equipment_models").select("brand, name, model_name")
          .eq("id", p.equipmentModelId).eq("org_id", orgId).maybeSingle();
        if (errM) console.error(`[documents-repondre] modèle illisible (code ${errM.code ?? "inconnu"})`);
        const mm = m as Ligne | null;
        const nom = mm ? [texte(mm.brand), texte(mm.model_name) || texte(mm.name)].filter(Boolean).join(" ") : "";
        if (nom) {
          for (const [id, noms] of appareilsParDocument) {
            if (noms.includes(nom)) appareilsParDocument.set(id, [nom, ...noms.filter((n) => n !== nom)]);
          }
          // La recherche bornée à ce modèle ne rend que des documents de ce modèle : un document sans libellé (trouvé par
          // ses cibles dans la référence commune, sans ligne de l'organisation) est nommé par ce modèle.
          if (!p.clientId) {
            for (const id of idsDocuments) if (!appareilsParDocument.get(id)?.length) appareilsParDocument.set(id, [nom]);
          }
        }
      }
    }
    const passages = lignes.map((l, i) => ({
      rang: i + 1, passageId: l.passage_id, documentId: l.document_id, titre: l.titre ?? "Document", typeDocument: l.document_type,
      pageDebut: l.page_debut, pageFin: l.page_fin, section: l.titre_section, contenu: l.contenu,
      bucket: l.bucket, chemin: l.storage_path, appareils: appareilsParDocument.get(l.document_id) ?? [],
      autorite: l.autorite ?? null, remplacePar: l.remplace_par_titre ?? null,
    }));

    // 4. Fiche du client : lectures au jeton, en parallèle, colonnes de COLONNES_CONTEXTE seulement. Une lecture
    //    en erreur rend null pour sa partie (elle n'apparaît pas) et est COMPTÉE : un refus de la RLS rend des lignes
    //    vides, une erreur est donc une panne. Fiche vide par panne ⇒ « fiche indisponible », jamais « rien à lire ».
    let fiche = { texte: "", vide: true, tronque: false };
    let partiesEnErreur = 0;
    if (client) {
      const cl = client;
      const colonnes = (liste: readonly string[]) => liste.join(", ");
      const partie = async (nom: string, lecture: PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<unknown> => {
        try {
          const { data, error } = await lecture;
          if (error) {
            partiesEnErreur += 1;
            console.error(`[documents-repondre] fiche : ${nom} illisible (code ${error.code ?? "inconnu"})`);
            return null;
          }
          return data ?? null;
        } catch {
          partiesEnErreur += 1;
          console.error(`[documents-repondre] fiche : ${nom} illisible (erreur)`);
          return null;
        }
      };
      const lireAppareils = async () => {
        if (!cl.project_id) return { appareils: null, modeles: null };
        const appareils = await partie("appareils", user.from("majordhome_equipments")
          .select(colonnes(COLONNES_CONTEXTE.appareils)).eq("project_id", cl.project_id).limit(APPAREILS_LUS_MAX)) as Ligne[] | null;
        const ids = [...new Set((appareils ?? []).map((a) => a.equipment_model_id).filter((x): x is string => typeof x === "string"))];
        const modeles = ids.length
          ? await partie("modèles", user.from("majordhome_equipment_models")
            .select(colonnes(COLONNES_CONTEXTE.modeles)).eq("org_id", orgId).in("id", ids))
          : null;
        return { appareils, modeles };
      };
      const lireInterventions = () => partie("interventions", user.from("majordhome_interventions")
        .select(colonnes(COLONNES_CONTEXTE.interventions)).is("parent_id", null)
        .or(cl.project_id ? `client_id.eq.${cl.id},project_id.eq.${cl.project_id}` : `client_id.eq.${cl.id}`)
        .order("created_at", { ascending: false }).limit(INTERVENTIONS_MAX));
      const lireContrat = () => partie("contrat", user.from("majordhome_contracts")
        .select(colonnes(COLONNES_CONTEXTE.contrat)).eq("org_id", orgId).eq("client_id", cl.id).limit(1).maybeSingle());
      // Les devis ne sont lus que par qui a le droit de les voir.
      const lireDevis = async () => {
        if (!(await droit({ p_resource: "devis", p_action: "view" }))) return { devisNatifs: null, lignesDevis: null, devisPennylane: null };
        const natifs = async () => {
          const devisNatifs = await partie("devis", user.from("majordhome_quotes")
            .select(colonnes(COLONNES_CONTEXTE.devisNatifs)).eq("org_id", orgId).eq("client_id", cl.id)
            .order("created_at", { ascending: false }).limit(DEVIS_MAX)) as Ligne[] | null;
          const ids = (devisNatifs ?? []).map((d) => d.id).filter((x): x is string => typeof x === "string");
          const lignesDevis = ids.length
            ? await partie("lignes de devis", user.from("majordhome_quote_lines")
              .select(colonnes(COLONNES_CONTEXTE.lignesDevis)).in("quote_id", ids).order("sort_order", { ascending: true }).limit(LIGNES_LUES_MAX))
            : null;
          return { devisNatifs, lignesDevis };
        };
        // Devis Pennylane : par le client Pennylane rattaché à la fiche (mêmes filtres que pennylane.service.js).
        const pennylane = async () => {
          const pont = await partie("lien Pennylane", user.from("majordhome_pennylane_sync").select("pennylane_id")
            .eq("org_id", orgId).eq("entity_type", "client").eq("local_id", cl.id).limit(1).maybeSingle()) as Ligne | null;
          if (pont?.pennylane_id === undefined || pont?.pennylane_id === null) return null;
          return await partie("devis Pennylane", user.from("majordhome_pennylane_quotes")
            .select(colonnes(COLONNES_CONTEXTE.devisPennylane)).eq("org_id", orgId).eq("customer_id", pont.pennylane_id)
            .order("quote_date", { ascending: false }).limit(DEVIS_MAX));
        };
        const [n, devisPennylane] = await Promise.all([natifs(), pennylane()]);
        return { ...n, devisPennylane };
      };
      const [a, interventions, contrat, d] = await Promise.all([lireAppareils(), lireInterventions(), lireContrat(), lireDevis()]);
      fiche = construireContexteClient({ ...a, interventions, contrat, ...d });
    }

    // 5. Rien à donner à lire au modèle : aucun appel, aucun crédit, une phrase.
    const ficheIncomplete = partiesEnErreur > 0;
    const decision = decisionAppel({ passages, clientId: p.clientId, contexteVide: fiche.vide, ficheIncomplete });
    if (decision === "fiche_indisponible") return refus("fiche_indisponible");
    if (decision !== "appeler") {
      const rendu = reponseSansModele(decision);
      const questionId = await ranger(p, rendu, true, { modele: null, cout_usd: 0, credits: 0, duree_ms: r.dureeMs }, null);
      return ok({ question_id: questionId, reponse: rendu, par_mots_seulement: r.parMotsSeulement });
    }

    // 6. Crédits réservés AVANT l'appel, sur la consigne réellement envoyée.
    if (!iaConfiguree()) {
      console.error("[documents-repondre] ANTHROPIC_API_KEY absent");
      return refus("ia_indisponible");
    }
    const modele = USAGES.question_documents.modele as string; // modèle DEMANDÉ : tarifé et journalisé
    const { system, blocs } = construireConsigneQuestion({ question: p.question, passages, contexte: fiche.texte, ficheIncomplete, appareils, avecFiche: Boolean(p.clientId) });
    const caracteres = system.length + blocs.reduce((n: number, b: { text: string }) => n + b.text.length, 0);
    let reservation;
    try {
      reservation = await reserverCredits(admin, {
        orgId, userId, usage: "question_documents", settings,
        creditsMax: creditsMaxQuestion({ caracteres, maxTokens: MAX_TOKENS_QUESTION, modele }), objet: {},
      });
    } catch (e) {
      if (codeDe(e) === "42501") return refus("non_autorise");
      throw e;
    }
    if (!reservation.ok) return refus("credits_epuises", { solde: reservation.solde });

    // 7. Le modèle.
    const appel = await appelerClaude({ modele, system, blocs, outil: OUTIL_REPONSE_QUESTION, maxTokens: MAX_TOKENS_QUESTION });
    if (!appel.ok) {
      await annulerCredits(admin, reservation.id, modele, appel.dureeMs, appel.refus ? "refus_modele" : "ia_indisponible", appel.usage);
      return refus("ia_indisponible");
    }

    // 8. Vérification : une citation qui ne vise pas un passage fourni est retirée ; forme non respectée = rien débité.
    const verif = verifierReponseQuestion(appel.entree, { nbPassages: passages.length, avecContexte: !fiche.vide });
    if (!verif.ok) {
      await annulerCredits(admin, reservation.id, modele, appel.dureeMs, "reponse_illisible", appel.usage);
      return refus("reponse_illisible");
    }

    // 9. Règlement au coût réel, puis rangement. Ce qui a coûté est rendu même si l'un des deux échoue.
    let credits: number | null = null;
    try {
      const regle = await reglerCredits(admin, reservation.id, { modele, usage: appel.usage, dureeMs: appel.dureeMs });
      credits = typeof regle.credits_reels === "number" ? regle.credits_reels : null;
    } catch (e) {
      console.error(`[documents-repondre] règlement impossible (code ${codeDe(e) ?? "inconnu"})`);
    }
    const rendu = reponseAGarder(verif, passages, { modele: appel.modele });
    const questionId = await ranger(p, rendu, verif.rienTrouve, {
      modele, cout_usd: appel.usage ? coutUsd(modele, appel.usage) : null, credits, duree_ms: Math.round(appel.dureeMs + r.dureeMs),
    }, reservation.id);
    return ok({ question_id: questionId, reponse: rendu, par_mots_seulement: r.parMotsSeulement });
  } catch (e) {
    // Le code Postgres / PostgREST quand il existe (jamais le texte demandé, le client ni une clé).
    const code = codeDe(e);
    console.error(`[documents-repondre] ${action || "?"}${code ? ` (code ${code})` : ""} : ${sanitizeError(e, "erreur interne")}`);
    return jsonResponse({ error: sanitizeError(e, "erreur interne") }, 500, req);
  }
});
