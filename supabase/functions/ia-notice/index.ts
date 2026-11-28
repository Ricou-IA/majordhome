// ia-notice — « Demander à la notice » : question posée aux documents du modèle fabricant d'un appareil (notices,
// procédures, fiches techniques), réponse vérifiée et gardée. Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md
// §§ 6.1 à 6.3.
//
// verify_jwt:true + requireOrgMembership + module `ia_service` + user_can(assistant_pieces, use) au jeton de
// l'utilisateur. POST { org_id, action, … }, actions FERMÉES :
//   - etat { equipment_id }                             → { palier, solde, estimation, documents: [{ id, titre, type, statut }], peutDemander, raison }
//   - preparer { equipment_id, document_id }            → { statut, pages_faites, nb_pages } (UN document, ≤ 10 pages lues par l'image)
//   - demander { equipment_id, intervention_id?, demande } → { question_id, reponse }
//   - historique { equipment_id }                       → les 20 dernières questions de cet appareil
//
// Ce qui part au modèle : marque, nom et référence du modèle, texte vérifié des documents, nomenclature (repère,
// référence, désignation — jamais un prix), la demande contrôlée. Le client est lu pour le SEUL contrôle de la demande.
// Texte d'un document : préparé une fois par contenu (majordhome.document_textes) — relevé sur le site du fabricant =
// commun (empreinte etag:… lue dans le chemin, préparation payée par la plateforme et journalisée) ; déposé à la main =
// propre à l'org (empreinte sha256:…, préparation débitée comme une question).
// Échec définitif d'un document (PDF illisible, aucune page) seulement ; une erreur passagère du fournisseur n'écrit
// rien : le bail expire, la préparation suivante reprend là où elle s'est arrêtée.
//
// Réponses : HTTP 200 { data, error } où `error` est un code de src/lib/ia/codes.js ; refus d'authentification 401/403 ;
// panne inattendue 500 (sanitizeError). Secret : ANTHROPIC_API_KEY.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireOrgMembership, jsonResponse, buildCorsHeaders, sanitizeError } from "../_shared/auth.ts";
import { moduleActif } from "../_shared/modules.js";
import { DOTATIONS, USAGES, moisParis, palierDe } from "../_shared/ia/credits.js";
import { choisirMethode } from "../_shared/ia/lisibilite.js";
import { OUTIL_REPONSE, construireConsigneNotice, verifierReponse } from "../_shared/ia/reponseNotice.js";
import {
  annulerCredits, appelerClaude, detailsAppel, extrairePages, iaConfiguree, lirePdfTexte, reglerCredits, reserverCredits,
  sha256Hex, versBase64,
} from "../_shared/ia.ts";
import {
  COLONNES_NOMENCLATURE, PAGES_PAR_LOT, PLAFOND_CARACTERES, SYSTEM_TRANSCRIPTION, assemblerDocuments, consigneTranscription,
  creditsMaxPreparation, creditsMaxQuestion, documentsUtilisables, empreinteReleve, etatPreparation, gardesAppareil,
  lireTranscription, ordreDesGardes, pagesRestantes, reponseAGarder, statutDocument,
} from "./gardes.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["etat", "preparer", "demander", "historique"]);
const BUCKET = "product-documents";
const OCTETS_MAX = 50 * 1024 * 1024;
const MAX_TOKENS_QUESTION = 4096;
const MAX_TOKENS_TRANSCRIPTION = 32000;
const BRUT_MAX = 20000;
const LIGNES_PAR_PAGE = 1000;

type Equipement = { id: string; project_id: string | null; equipment_model_id: string | null };
type DocVue = {
  id: string; document_type: string; label: string | null; file_name: string | null; storage_path: string;
  mime_type: string | null; from_site: boolean | null; created_at: string | null;
};
type PageTexte = { page: number; texte: string };
type LigneTexte = {
  id: string; empreinte: string; portee: "commun" | "organisation"; statut: string; methode: string | null;
  nb_pages: number | null; pages: PageTexte[] | null; qualite: Record<string, unknown> | null; erreur: string | null;
  termine_at: string | null;
};
type Identite = { empreinte: string; portee: "commun" | "organisation"; octets: Uint8Array | null };

const uuidOuVide = (v: unknown): string => (typeof v === "string" && UUID.test(v) ? v : "");
const titreDe = (d: DocVue): string => d.label?.trim() || d.file_name?.trim() || "Document";
const codeDe = (e: unknown): string | null =>
  e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null;
const messageDe = (e: unknown): string =>
  e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string" ? (e as { message: string }).message : "";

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
  const admin = auth.supabase; // service_role : chaque lecture ci-dessous filtre l'org validée (org CORE)
  const userId = auth.userId;

  const ok = (data: unknown) => jsonResponse({ data, error: null }, 200, req);
  const refus = (code: string, data: unknown = null) => jsonResponse({ data, error: code }, 200, req);

  // ---------------------------------------------------------------- lectures communes
  const chargerAppareil = async (equipmentId: string): Promise<Equipement | null> => {
    if (!equipmentId) return null;
    const { data: eq, error } = await admin.from("majordhome_equipments")
      .select("id, project_id, equipment_model_id").eq("id", equipmentId).maybeSingle();
    if (error) throw error;
    const e = eq as Equipement | null;
    if (!e?.project_id) return null;
    // La vue n'a pas d'org_id : l'org est celle du projet (core.projects.org_id, org CORE).
    const { data: projet, error: errProjet } = await admin.schema("core").from("projects")
      .select("id").eq("id", e.project_id).eq("org_id", orgId).maybeSingle();
    if (errProjet) throw errProjet;
    return projet ? e : null;
  };

  const chargerDocuments = async (equipmentId: string): Promise<DocVue[]> => {
    const { data, error } = await admin.from("majordhome_equipment_model_documents")
      .select("id, document_type, label, file_name, storage_path, mime_type, from_site, created_at")
      .eq("equipment_id", equipmentId).eq("org_id", orgId);
    if (error) throw error;
    return documentsUtilisables((data ?? []) as DocVue[]);
  };

  const telecharger = async (chemin: string): Promise<Uint8Array> => {
    const { data, error } = await admin.storage.from(BUCKET).download(chemin);
    if (error || !data) throw error ?? new Error("document introuvable dans le stockage");
    if (data.size > OCTETS_MAX) throw new Error("document trop lourd");
    return new Uint8Array(await data.arrayBuffer());
  };

  /** Empreinte et portée : relevé = etag du chemin (sans téléchargement), sinon sha256 du contenu (téléchargé). */
  const identifier = async (d: DocVue): Promise<Identite> => {
    const releve = d.from_site === true ? empreinteReleve(d.storage_path) : null;
    if (releve) return { empreinte: releve, portee: "commun", octets: null };
    const octets = await telecharger(d.storage_path);
    return { empreinte: `sha256:${await sha256Hex(octets)}`, portee: "organisation", octets };
  };

  /** Textes enregistrés, sans bail (document_textes_lire : lignes communes + lignes de CETTE org seulement). */
  const lireTextes = async (empreintes: string[]): Promise<LigneTexte[]> => {
    if (!empreintes.length) return [];
    const { data, error } = await admin.rpc("document_textes_lire", { p_empreintes: empreintes, p_org_id: orgId });
    if (error) throw error;
    return Array.isArray(data) ? data as LigneTexte[] : [];
  };
  const ligneDe = (lignes: LigneTexte[], id: Identite): LigneTexte | null =>
    lignes.find((l) => l.empreinte === id.empreinte && l.portee === id.portee) ?? null;

  /**
   * Solde du mois, même règle que ia_credit_reserver (seule autre définition, côté base) : dotation du palier moins les
   * crédits réels des lignes réglées depuis le début du mois (Paris) et les réservations de moins de 15 minutes.
   * Les lignes réglées portent toujours regle_at (ia_credit_regler et ia_usage_journaliser le posent).
   */
  const soldeDuMois = async (settings: Record<string, unknown>): Promise<number> => {
    const dotation = DOTATIONS[palierDe(settings)];
    const { debut } = moisParis(new Date());
    const depuis15 = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const somme = async (statut: string, colonneDate: string, borne: string, colonneCredits: string, strict: boolean) => {
      let total = 0;
      for (let de = 0; ; de += LIGNES_PAR_PAGE) {
        let requete = admin.from("majordhome_ia_usages").select(`id, ${colonneCredits}`)
          .eq("org_id", orgId).eq("statut", statut);
        requete = strict ? requete.gt(colonneDate, borne) : requete.gte(colonneDate, borne);
        const { data, error } = await requete.order("id").range(de, de + LIGNES_PAR_PAGE - 1);
        if (error) throw error;
        const lignes = (data ?? []) as unknown as Array<Record<string, number | null>>;
        for (const l of lignes) total += Number(l[colonneCredits] ?? 0);
        if (lignes.length < LIGNES_PAR_PAGE) break;
      }
      return total;
    };
    const [reels, reserves] = await Promise.all([
      somme("reglee", "regle_at", debut, "credits_reels", false),
      somme("reservee", "created_at", depuis15, "credits_reserves", true),
    ]);
    return Math.max(0, dotation - reels - reserves);
  };

  try {
    if (!ACTIONS.has(action)) return refus("action_inconnue");

    // Module de l'offre (Baikal), fermé par défaut ; le palier se lit dans les mêmes réglages.
    const { data: org, error: errOrg } = await admin.schema("core").from("organizations")
      .select("settings").eq("id", orgId).maybeSingle();
    if (errOrg) throw errOrg;
    const settings = ((org?.settings as Record<string, unknown> | null) ?? {});
    const moduleOuvert = moduleActif(settings, "ia_service");
    if (!moduleOuvert) return refus("module_ferme");

    // Droit au jeton de l'utilisateur (grille des droits de l'org) ; garde positive.
    const user = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: autorise, error: errDroit } = await user.rpc("user_can", {
      p_org_id: orgId, p_resource: "assistant_pieces", p_action: "use",
    });
    if (errDroit) console.error(`[ia-notice] user_can en erreur : code ${errDroit.code ?? "inconnu"}`);
    const droit = !errDroit && autorise === true;

    const equipmentId = uuidOuVide(body.equipment_id);
    const appareil = await chargerAppareil(equipmentId);
    const garde = gardesAppareil({ moduleOuvert, droit, appareil, exigerModele: action === "preparer" });
    if (garde) return refus(garde);
    const eq = appareil as Equipement;

    // ---------------------------------------------------------------- etat
    if (action === "etat") {
      const palier = palierDe(settings);
      const estimation = USAGES.question_notice.estimation;
      const solde = await soldeDuMois(settings);
      if (!eq.equipment_model_id) {
        return ok({ palier, solde, estimation, documents: [], peutDemander: false, raison: "sans_modele" });
      }
      const docs = await chargerDocuments(eq.id);
      // Un document déposé à la main est téléchargé pour son empreinte ; s'il ne se lit pas, il reste « à préparer ».
      const identites = await Promise.all(docs.map(async (d) => {
        try { return await identifier(d); } catch (e) {
          console.error(`[ia-notice] etat : document ${d.id} illisible dans le stockage (${codeDe(e) ?? "erreur"})`);
          return null;
        }
      }));
      const lignes = await lireTextes(identites.flatMap((i) => (i ? [i.empreinte] : [])));
      const maintenant = Date.now();
      const documents = docs.map((d, i) => ({
        id: d.id, titre: titreDe(d), type: d.document_type,
        statut: identites[i] ? statutDocument(ligneDe(lignes, identites[i] as Identite), maintenant) : "a_preparer",
      }));
      const global = etatPreparation(documents);
      let raison: string | null = null;
      if (!documents.length) raison = "sans_document";
      else if (global === "echec") raison = "document_illisible";
      else if (global !== "pret") raison = "preparation_en_cours";
      else if (solde < estimation) raison = "credits_epuises";
      return ok({ palier, solde, estimation, documents, peutDemander: raison === null, raison });
    }

    // ---------------------------------------------------------------- historique
    if (action === "historique") {
      const { data, error } = await admin.from("majordhome_notice_questions")
        .select("id, equipment_model_id, intervention_id, demande, reponse, created_by_name, created_at")
        .eq("org_id", orgId).eq("equipment_id", eq.id).order("created_at", { ascending: false }).limit(20);
      if (error) throw error;
      return ok(data ?? []);
    }

    // ---------------------------------------------------------------- preparer
    if (action === "preparer") {
      const documentId = uuidOuVide(body.document_id);
      const doc = (await chargerDocuments(eq.id)).find((d) => d.id === documentId);
      if (!doc) return refus("sans_document");
      const id = await identifier(doc);
      const etatDe = async () => {
        const l = ligneDe(await lireTextes([id.empreinte]), id);
        const nb = l?.nb_pages ?? 0;
        const statut = statutDocument(l, Date.now());
        return { statut, pages_faites: statut === "pret" ? nb : null, nb_pages: l?.nb_pages ?? null };
      };

      const { data: prise, error: errPrise } = await admin.rpc("document_texte_prendre", {
        p_empreinte: id.empreinte, p_portee: id.portee, p_org_id: id.portee === "commun" ? null : orgId,
      });
      if (errPrise) throw errPrise;
      const p = (prise ?? {}) as { etat?: string; id?: string; jeton?: string };
      if (p.etat !== "pris" || !p.id || !p.jeton) return ok(await etatDe()); // prêt, occupé ou échec récent
      const texteId = p.id;
      const jeton = p.jeton;

      const avancer = async (pages: PageTexte[], statut: "en_cours" | "pret" | "echec", extra: {
        methode?: string | null; qualite?: Record<string, unknown> | null; nbPages?: number | null; erreur?: string | null;
      } = {}) => {
        const { error } = await admin.rpc("document_texte_avancer", {
          p_id: texteId, p_pages: pages, p_methode: extra.methode ?? null, p_qualite: extra.qualite ?? null,
          p_nb_pages: extra.nbPages ?? null, p_statut: statut, p_erreur: extra.erreur ?? null, p_jeton: jeton,
        });
        return error;
      };
      /** Bail perdu ou document terminé par un autre : rien d'écrit, on rend l'état relu. */
      const repli = async (error: { code?: string; message?: string }) => {
        if (error.code === "55000" && (error.message === "bail_perdu" || error.message === "document_deja_termine")) {
          console.error(`[ia-notice] préparation ${texteId} : ${error.message}, rien d'écrit`);
          return ok(await etatDe());
        }
        throw error;
      };
      const echecDefinitif = async (erreur: string) => {
        const e = await avancer([], "echec", { erreur });
        if (e) return await repli(e);
        return ok({ statut: "echec", pages_faites: 0, nb_pages: null });
      };

      const octets = id.octets ?? await telecharger(doc.storage_path);
      let brutes: string[];
      try { brutes = await lirePdfTexte(octets); } catch {
        return await echecDefinitif("pdf_illisible");
      }
      if (!brutes.length) return await echecDefinitif("aucune_page");
      const choix = choisirMethode(brutes);
      const nbPages = brutes.length;
      const pagesTexte: PageTexte[] = choix.pages.flatMap((t, i) => (t ? [{ page: i + 1, texte: t }] : []));
      const deja = ligneDe(await lireTextes([id.empreinte]), id);
      const restantes = pagesRestantes(choix.pagesALire, deja?.pages ?? []);
      const nonTranscritesAvant = Number((deja?.qualite as { pagesNonTranscrites?: number } | null)?.pagesNonTranscrites ?? 0);
      const qualite = (nonTranscrites: number) => ({ ...choix.qualite, pagesNonTranscrites: nonTranscrites });

      if (!restantes.length) {
        const e = await avancer(pagesTexte, "pret", { methode: choix.methode, qualite: qualite(nonTranscritesAvant), nbPages });
        if (e) return await repli(e);
        return ok({ statut: "pret", pages_faites: nbPages, nb_pages: nbPages });
      }

      // Pages lues par l'image : un lot de PAGES_PAR_LOT, extrait dans un petit PDF (le fournisseur facture chaque page).
      const lot = restantes.slice(0, PAGES_PAR_LOT);
      let pdfLot: Uint8Array;
      try {
        pdfLot = await extrairePages(octets, lot);
      } catch {
        // Pages impossibles à extraire (PDF abîmé) : le document entier ne partira pas non plus (il peut être chiffré,
        // et chaque appel le facturerait en entier). Ses pages à lire sont notées vides et comptées ; le texte déjà lu
        // reste exploitable. Aucun texte du tout : échec définitif.
        console.error(`[ia-notice] préparation ${texteId} : extraction de pages impossible, ${restantes.length} page(s) non transcrite(s)`);
        if (!pagesTexte.length) return await echecDefinitif("pdf_illisible");
        const vides = restantes.map((n) => ({ page: n, texte: "" }));
        const e = await avancer([...pagesTexte, ...vides], "pret", {
          methode: choix.methode, qualite: { ...qualite(nonTranscritesAvant + vides.length), extraction: "impossible" }, nbPages,
        });
        if (e) return await repli(e);
        return ok({ statut: "pret", pages_faites: nbPages, nb_pages: nbPages });
      }
      const consigne = consigneTranscription(lot);

      // Le texte déjà lu est écrit avant l'appel : il renouvelle le bail (3 minutes) pour la durée de l'appel.
      const eAvant = await avancer(pagesTexte, "en_cours", { methode: choix.methode, qualite: qualite(nonTranscritesAvant), nbPages });
      if (eAvant) return await repli(eAvant);

      const modele = USAGES.preparation_document.modele as string;
      const objet = { equipment_id: eq.id, equipment_model_id: eq.equipment_model_id };
      let reservation: string | null = null;
      if (id.portee === "organisation") {
        const r = await reserverCredits(admin, {
          orgId, userId, usage: "preparation_document", settings, objet,
          creditsMax: creditsMaxPreparation(lot.length, MAX_TOKENS_TRANSCRIPTION),
        });
        if (!r.ok) return refus("credits_epuises", { solde: r.solde });
        reservation = r.id;
      }
      const journaliserCommun = async (usage: Parameters<typeof detailsAppel>[1], dureeMs: number, codeErreur: string | null) => {
        if (id.portee !== "commun") return;
        const { error } = await admin.rpc("ia_usage_journaliser", {
          p_org_id: orgId, p_user_id: userId, p_usage: "preparation_document",
          p_details: { ...detailsAppel(modele, usage, dureeMs, codeErreur), ...objet },
        });
        if (error) console.error(`[ia-notice] journal de préparation impossible (code ${error.code ?? "inconnu"})`);
      };

      const appel = await appelerClaude({
        modele, system: SYSTEM_TRANSCRIPTION, maxTokens: MAX_TOKENS_TRANSCRIPTION,
        blocs: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: versBase64(pdfLot) } },
          { type: "text", text: consigne },
        ],
      });
      if (!appel.ok) {
        // Erreur passagère ou refus : rien n'est marqué en échec, le bail expire, la suite reprendra ce lot.
        if (reservation) await annulerCredits(admin, reservation, modele, appel.dureeMs, "ia_indisponible", appel.usage);
        await journaliserCommun(appel.usage, appel.dureeMs, "ia_indisponible");
        return refus("ia_indisponible");
      }
      if (reservation) {
        try { await reglerCredits(admin, reservation, { modele, usage: appel.usage, dureeMs: appel.dureeMs }); } catch (e) {
          console.error(`[ia-notice] règlement de la préparation impossible (code ${codeDe(e) ?? "inconnu"})`);
        }
      }
      await journaliserCommun(appel.usage, appel.dureeMs, null);

      const complet = appel.stopReason !== "max_tokens";
      const lu = lireTranscription(appel.texte, lot, { complet });
      // Réponse complète : une page non rendue est notée vide (comptée, jamais inventée) pour ne pas la redemander sans fin.
      // Réponse coupée : les pages non rendues restent à lire ; si aucune ne l'a été, la première est notée vide.
      let vides = complet ? lu.manquantes : [];
      if (!complet && !lu.pages.length) vides = [lot[0]];
      const nouvelles: PageTexte[] = [...lu.pages, ...vides.map((n) => ({ page: n, texte: "" }))];
      const resteApres = restantes.filter((n) => !nouvelles.some((x) => x.page === n));
      const statut = resteApres.length ? "en_cours" : "pret";
      const e = await avancer(nouvelles, statut, {
        methode: choix.methode, qualite: qualite(nonTranscritesAvant + vides.length), nbPages,
      });
      if (e) return await repli(e);
      return ok({ statut, pages_faites: nbPages - resteApres.length, nb_pages: nbPages });
    }

    // ---------------------------------------------------------------- demander
    const demande = typeof body.demande === "string" ? body.demande.trim() : "";
    const interventionBrute = body.intervention_id;
    const interventionId = interventionBrute == null || interventionBrute === "" ? null : uuidOuVide(interventionBrute);
    if (interventionId === "") return refus("equipement_introuvable");

    const [fiche, proprietaire] = await Promise.all([
      eq.equipment_model_id
        ? admin.from("majordhome_equipment_models").select("id, brand, reference, name")
          .eq("id", eq.equipment_model_id).eq("org_id", orgId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      admin.from("majordhome_clients").select("first_name, last_name, company_name, phone, phone_secondary, email")
        .eq("project_id", eq.project_id as string).eq("org_id", orgId).maybeSingle(),
    ]);
    if (fiche.error) throw fiche.error;
    if (proprietaire.error) throw proprietaire.error;
    const modeleFab = fiche.data as { id: string; brand: string | null; reference: string | null; name: string | null } | null;
    // Le client ne sert qu'ici : il n'entre ni dans la consigne, ni dans un journal, ni dans la réponse gardée.
    const c = proprietaire.data as {
      first_name: string | null; last_name: string | null; company_name: string | null;
      phone: string | null; phone_secondary: string | null; email: string | null;
    } | null;
    const ecart = ordreDesGardes({
      moduleOuvert, droit,
      appareil: { equipment_model_id: modeleFab ? eq.equipment_model_id : null },
      demande,
      client: c ? { nom: c.last_name, prenom: c.first_name, societe: c.company_name, telephone: c.phone, telephone2: c.phone_secondary, email: c.email } : null,
    });
    if (ecart) return refus(ecart);
    const modeleId = eq.equipment_model_id as string;

    const docs = await chargerDocuments(eq.id);
    if (!docs.length) return refus("sans_document");
    const identites = await Promise.all(docs.map((d) => identifier(d)));
    const lignes = await lireTextes(identites.map((i) => i.empreinte));
    const maintenant = Date.now();
    const parDoc = docs.map((d, i) => ({ doc: d, ligne: ligneDe(lignes, identites[i]) }));
    const statuts = parDoc.map((x) => ({ statut: statutDocument(x.ligne, maintenant) }));
    const global = etatPreparation(statuts);
    if (global === "echec") return refus("document_illisible");
    if (global !== "pret") return refus("preparation_en_cours");

    const { documents, tronque } = assemblerDocuments(
      parDoc.filter((x) => x.ligne?.statut === "pret").map((x) => ({
        id: x.doc.id, titre: titreDe(x.doc),
        pages: [...(x.ligne?.pages ?? [])].sort((a, b) => a.page - b.page),
      })),
      PLAFOND_CARACTERES,
    );
    if (!documents.length) return refus("document_illisible");

    const nomenclature: Array<Record<string, unknown>> = [];
    for (let de = 0; ; de += LIGNES_PAR_PAGE) {
      const { data, error } = await admin.from("majordhome_equipment_model_parts")
        .select(COLONNES_NOMENCLATURE.join(", ")).eq("equipment_model_id", modeleId).eq("org_id", orgId)
        .order("position", { ascending: true }).order("id", { ascending: true }).range(de, de + LIGNES_PAR_PAGE - 1);
      if (error) throw error;
      const lot = (data ?? []) as unknown as Array<Record<string, unknown>>;
      nomenclature.push(...lot);
      if (lot.length < LIGNES_PAR_PAGE) break;
    }

    const { system, blocs } = construireConsigneNotice({
      appareil: { marque: modeleFab?.brand ?? undefined, nom: modeleFab?.name ?? undefined, reference: modeleFab?.reference ?? undefined },
      documents,
      nomenclature: nomenclature.map((l) => ({
        repere: l.repere as string | undefined, reference: l.piece_reference as string | undefined, designation: l.piece_name as string | undefined,
      })),
      demande,
    });
    if (!iaConfiguree()) {
      console.error("[ia-notice] ANTHROPIC_API_KEY absent");
      return refus("ia_indisponible");
    }

    const modele = USAGES.question_notice.modele as string;
    let reservation;
    try {
      reservation = await reserverCredits(admin, {
        orgId, userId, usage: "question_notice", settings,
        objet: { equipment_id: eq.id, equipment_model_id: modeleId, intervention_id: interventionId },
        creditsMax: creditsMaxQuestion({
          caracteresDocuments: blocs[0].text.length,
          caracteresReste: system.length + blocs.slice(1).reduce((n, b) => n + b.text.length, 0),
          maxTokens: MAX_TOKENS_QUESTION,
        }),
      });
    } catch (e) {
      if (codeDe(e) === "P0002") return refus("equipement_introuvable"); // équipement, modèle ou intervention hors org
      if (codeDe(e) === "42501" && messageDe(e) === "not_authorized") return refus("droit_requis");
      throw e;
    }
    if (!reservation.ok) return refus("credits_epuises", { solde: reservation.solde });

    const appel = await appelerClaude({ modele, system, blocs, outil: OUTIL_REPONSE, maxTokens: MAX_TOKENS_QUESTION });
    if (!appel.ok) {
      await annulerCredits(admin, reservation.id, modele, appel.dureeMs, "ia_indisponible", appel.usage);
      return refus("ia_indisponible");
    }
    const verif = verifierReponse(appel.entree, { documents, nomenclature });
    if (!verif.ok) {
      // Format non respecté : rien débité, le texte rendu est montré tel quel (jamais avalé), rien n'est gardé.
      await annulerCredits(admin, reservation.id, modele, appel.dureeMs, "reponse_illisible", appel.usage);
      return refus("reponse_illisible", { brut: (verif.brut || appel.texte).slice(0, BRUT_MAX) });
    }
    try {
      await reglerCredits(admin, reservation.id, { modele: appel.modele, usage: appel.usage, dureeMs: appel.dureeMs });
    } catch (e) {
      // La réponse a coûté : elle est rendue quand même ; la réservation non réglée expire dans 15 minutes.
      console.error(`[ia-notice] règlement de la question impossible (code ${codeDe(e) ?? "inconnu"})`);
    }

    const reponse = {
      ...reponseAGarder(verif, documents.map((d, i) => ({ rang: i + 1, id: d.id, titre: d.titre })), { tronque }),
      modele: appel.modele,
    };
    const { data: questionId, error: errRanger } = await admin.rpc("notice_question_ranger", {
      p_org_id: orgId, p_equipment_id: eq.id, p_equipment_model_id: modeleId, p_intervention_id: interventionId,
      p_demande: demande, p_reponse: reponse, p_ia_usage_id: reservation.id, p_user_id: userId,
    });
    if (errRanger) {
      if (errRanger.code === "22023" && errRanger.message === "modele_incoherent") return refus("sans_modele");
      if (errRanger.code === "42501" && errRanger.message === "not_authorized") return refus("droit_requis");
      if (errRanger.code === "P0002") return refus("equipement_introuvable");
      throw errRanger;
    }
    return ok({ question_id: questionId, reponse });
  } catch (e) {
    // Le code Postgres / PostgREST quand il existe (jamais la demande, le client ni une clé).
    const code = codeDe(e);
    console.error(`[ia-notice] ${action || "?"}${code ? ` (code ${code})` : ""} : ${sanitizeError(e, "erreur interne")}`);
    return jsonResponse({ error: sanitizeError(e, "erreur interne") }, 500, req);
  }
});
