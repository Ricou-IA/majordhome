// ia-notice — « Demander à la notice » : question posée aux documents du modèle fabricant d'un appareil (notices,
// procédures, fiches techniques), réponse vérifiée et gardée. Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md
// §§ 6.1 à 6.3.
//
// verify_jwt:true + requireOrgMembership + module `ia_service` + user_can(assistant_pieces, use) au jeton de
// l'utilisateur. POST { org_id, action, … }, actions FERMÉES :
//   - etat { equipment_id }                             → { palier, solde, estimation, reserve, documents: [{ id, titre, type, statut }], peutDemander, raison }
//       (estimation = prix affiché du registre ; reserve = crédits que `demander` réservera pour ces documents)
//   - preparer { equipment_id, document_id }            → { statut, pages_faites, nb_pages } (UN document, ≤ 4 pages lues par l'image)
//   - demander { equipment_id, intervention_id?, demande } → { question_id, reponse }
//   - historique { equipment_id }                       → les 20 dernières questions de cet appareil
//   - solde {}                                          → { palier, dotation, solde } (org_admin ; écran « Utilisation
//       de l'IA ») : public.ia_solde, la seule définition du solde (réservations de moins de 15 min déduites), borné à 0
//
// Ce qui part au modèle : marque, nom et référence du modèle, texte vérifié des documents, nomenclature (repère,
// référence, désignation — jamais un prix), la demande contrôlée. Le client est lu pour le SEUL contrôle de la demande.
// Texte d'un document : préparé une fois par contenu (majordhome.document_textes) — relevé sur le site du fabricant =
// commun (empreinte etag:… lue dans le chemin, préparation payée par la plateforme et journalisée) ; déposé à la main =
// propre à l'org (empreinte etag-org:… lue dans les métadonnées de l'objet Storage, sans téléchargement — à défaut
// taille-date:… —, préparation débitée comme une question). Seul `preparer` télécharge un document.
// Échec définitif d'un document (PDF illisible, aucune page) seulement ; une erreur passagère du fournisseur n'écrit
// rien : le bail expire, la préparation suivante reprend là où elle s'est arrêtée.
//
// Réponses : HTTP 200 { data, error } où `error` est un code de src/lib/ia/codes.js ; refus d'authentification 401/403 ;
// panne inattendue 500 (sanitizeError). Secret : ANTHROPIC_API_KEY.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireOrgMembership, jsonResponse, buildCorsHeaders, sanitizeError } from "../_shared/auth.ts";
import { moduleActif } from "../_shared/modules.js";
import { DOTATIONS, USAGES, palierDe } from "../_shared/ia/credits.js";
import { DEMANDE_MAX } from "../_shared/assistantPieces.js";
import { choisirMethode } from "../_shared/ia/lisibilite.js";
import { OUTIL_REPONSE, construireConsigneNotice, verifierReponse } from "../_shared/ia/reponseNotice.js";
import {
  annulerCredits, appelerClaude, detailsAppel, extrairePages, iaConfiguree, lirePdfTexte, reglerCredits, reserverCredits,
  versBase64,
} from "../_shared/ia.ts";
import {
  COLONNES_NOMENCLATURE, MAX_TOKENS_TRANSCRIPTION, OCTETS_MAX, PAGES_PAR_LOT, PLAFOND_CARACTERES, SYSTEM_TRANSCRIPTION,
  assemblerDocuments, codeRefusReservation, consigneTranscription, creditsMaxPreparation, creditsMaxQuestion, decisionApresEchec, documentTropLourd,
  documentsUtilisables, empreinteManuelle, empreinteReleve, essaisSansTexte, etatPreparation, gardesAppareil, issueDuLot, lireTranscription,
  issueFichierAbsent, ordreDesGardes, pagesRestantes, reponseAGarder, statutDocument, stockageIntrouvable,
} from "./gardes.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["etat", "preparer", "demander", "historique", "solde"]);
const BUCKET = "product-documents";
const MAX_TOKENS_QUESTION = 4096;
const BRUT_MAX = 20000;
const LIGNES_PAR_PAGE = 1000;

type Equipement = { id: string; project_id: string | null; equipment_model_id: string | null };
type DocVue = {
  id: string; document_type: string; label: string | null; file_name: string | null; storage_path: string;
  mime_type: string | null; from_site: boolean | null; created_at: string | null; file_size: number | null;
};
type PageTexte = { page: number; texte: string };
type LigneTexte = {
  id: string; empreinte: string; portee: "commun" | "organisation"; statut: string; methode: string | null;
  nb_pages: number | null; pages: PageTexte[] | null; qualite: Record<string, unknown> | null; erreur: string | null;
  termine_at: string | null;
};
type Identite = { empreinte: string; portee: "commun" | "organisation" };
/** Identité d'un document, ou pourquoi elle manque : trop lourd (refusé sans téléchargement) ou stockage illisible. */
type Identification = { identite: Identite; raison: null } | { identite: null; raison: "trop_lourd" | "introuvable" | "stockage" };
type Modele = { id: string; brand: string | null; reference: string | null; name: string | null };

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
      .select("id, document_type, label, file_name, storage_path, mime_type, from_site, created_at, file_size")
      .eq("equipment_id", equipmentId).eq("org_id", orgId);
    if (error) throw error;
    return documentsUtilisables((data ?? []) as DocVue[]);
  };

  const telecharger = async (chemin: string): Promise<Uint8Array> => {
    const { data, error } = await admin.storage.from(BUCKET).download(chemin);
    if (error || !data) throw error ?? new Error("document introuvable dans le stockage");
    if (data.size > OCTETS_MAX) throw Object.assign(new Error("document trop lourd"), { tropLourd: true });
    return new Uint8Array(await data.arrayBuffer());
  };

  /**
   * Empreinte et portée, SANS téléchargement : relevé = etag du chemin (commun) ; déposé à la main = etag des
   * métadonnées de l'objet Storage (`info()`, portée organisation, voir empreinteManuelle). Un document trop lourd
   * d'après sa taille enregistrée ou celle de l'objet est refusé ; un stockage illisible est rendu comme tel (jamais
   * levé), l'appelant décide.
   */
  const identifier = async (d: DocVue): Promise<Identification> => {
    const releve = d.from_site === true ? empreinteReleve(d.storage_path) : null;
    if (releve) return { identite: { empreinte: releve, portee: "commun" }, raison: null };
    if (documentTropLourd(d)) return { identite: null, raison: "trop_lourd" };
    const { data: info, error } = await admin.storage.from(BUCKET).info(d.storage_path);
    if (error || !info) {
      console.error(`[ia-notice] document ${d.id} illisible dans le stockage (${codeDe(error) ?? messageDe(error) ?? "erreur"})`);
      return { identite: null, raison: stockageIntrouvable(error) ? "introuvable" : "stockage" };
    }
    if (typeof info.size === "number" && info.size > OCTETS_MAX) return { identite: null, raison: "trop_lourd" };
    const empreinte = empreinteManuelle(info);
    if (!empreinte) {
      console.error(`[ia-notice] document ${d.id} : ni etag ni taille et date dans les métadonnées de l'objet`);
      return { identite: null, raison: "stockage" };
    }
    return { identite: { empreinte, portee: "organisation" }, raison: null };
  };
  /** Identifie les documents un par un (une requête de métadonnées chacun, aucun téléchargement). */
  const identifierTous = async (docs: DocVue[]): Promise<Identification[]> => {
    const sortie: Identification[] = [];
    for (const d of docs) sortie.push(await identifier(d));
    return sortie;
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

  /** Solde du mois : public.ia_solde, seule définition (celle que lit ia_credit_reserver). Affichage borné à 0. */
  const soldeDuMois = async (settings: Record<string, unknown>): Promise<number> => {
    const { data, error } = await admin.rpc("ia_solde", { p_org_id: orgId, p_dotation: DOTATIONS[palierDe(settings)] });
    if (error) throw error;
    return Math.max(0, Number(data ?? 0));
  };

  const chargerModele = async (modeleId: string | null): Promise<Modele | null> => {
    if (!modeleId) return null;
    const { data, error } = await admin.from("majordhome_equipment_models").select("id, brand, reference, name")
      .eq("id", modeleId).eq("org_id", orgId).maybeSingle();
    if (error) throw error;
    return data as Modele | null;
  };

  /** Nomenclature du modèle, colonnes autorisées seulement (jamais de prix d'achat ni de vente), lue en entier. */
  const chargerNomenclature = async (modeleId: string): Promise<Array<Record<string, unknown>>> => {
    const lignes: Array<Record<string, unknown>> = [];
    for (let de = 0; ; de += LIGNES_PAR_PAGE) {
      const { data, error } = await admin.from("majordhome_equipment_model_parts")
        .select(COLONNES_NOMENCLATURE.join(", ")).eq("equipment_model_id", modeleId).eq("org_id", orgId)
        .order("position", { ascending: true }).order("id", { ascending: true }).range(de, de + LIGNES_PAR_PAGE - 1);
      if (error) throw error;
      const lot = (data ?? []) as unknown as Array<Record<string, unknown>>;
      lignes.push(...lot);
      if (lot.length < LIGNES_PAR_PAGE) break;
    }
    return lignes;
  };

  /**
   * Documents d'un appareil et leur statut : identité (un document à la fois), texte enregistré, statut pour l'écran.
   * Trop lourd ou fichier introuvable dans le stockage = échec ; autre erreur de stockage (passagère) = à préparer.
   */
  const documentsEtTextes = async (equipmentId: string) => {
    const docs = await chargerDocuments(equipmentId);
    const identifications = await identifierTous(docs);
    const lignes = await lireTextes(identifications.flatMap((x) => (x.identite ? [x.identite.empreinte] : [])));
    const maintenant = Date.now();
    return docs.map((doc, i) => {
      const x = identifications[i];
      const ligne = x.identite ? ligneDe(lignes, x.identite) : null;
      const statut = x.identite ? statutDocument(ligne, maintenant) : x.raison === "stockage" ? "a_preparer" : "echec";
      return { doc, ligne, statut };
    });
  };

  /**
   * Consigne d'une question et crédits à réserver : documents prêts (notice d'abord, plafond), nomenclature, appareil.
   * Une seule construction pour `etat` (réserve affichée, demande de longueur maximale) et `demander`.
   */
  const consigneQuestion = (
    parDoc: Array<{ doc: DocVue; ligne: LigneTexte | null }>, modele: Modele | null,
    nomenclature: Array<Record<string, unknown>>, demande: string,
  ) => {
    const { documents, tronque } = assemblerDocuments(
      parDoc.filter((x) => x.ligne?.statut === "pret").map((x) => ({
        id: x.doc.id, titre: titreDe(x.doc), pages: [...(x.ligne?.pages ?? [])].sort((a, b) => a.page - b.page),
      })),
      PLAFOND_CARACTERES,
    );
    const { system, blocs } = construireConsigneNotice({
      appareil: { marque: modele?.brand ?? undefined, nom: modele?.name ?? undefined, reference: modele?.reference ?? undefined },
      documents,
      nomenclature: nomenclature.map((l) => ({
        repere: l.repere as string | undefined, reference: l.piece_reference as string | undefined, designation: l.piece_name as string | undefined,
      })),
      demande,
    });
    const creditsMax = creditsMaxQuestion({
      caracteresDocuments: blocs[0].text.length,
      caracteresReste: system.length + blocs.slice(1).reduce((n, b) => n + b.text.length, 0),
      maxTokens: MAX_TOKENS_QUESTION,
    });
    return { documents, tronque, system, blocs, creditsMax };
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

    // ---------------------------------------------------------------- solde (administrateur, sans appareil)
    if (action === "solde") {
      if (auth.membershipRole !== "org_admin") return refus("droit_requis");
      const palier = palierDe(settings);
      return ok({ palier, dotation: DOTATIONS[palier], solde: await soldeDuMois(settings) });
    }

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
        return ok({ palier, solde, estimation, reserve: null, documents: [], peutDemander: false, raison: "sans_modele" });
      }
      const parDoc = await documentsEtTextes(eq.id);
      const documents = parDoc.map((x) => ({ id: x.doc.id, titre: titreDe(x.doc), type: x.doc.document_type, statut: x.statut }));
      const global = etatPreparation(documents);
      let raison: string | null = null;
      // Réserve = ce que demander réservera pour ces documents (demande de longueur maximale), pas l'estimation affichée.
      let reserve: number | null = null;
      if (!documents.length) raison = "sans_document";
      else if (global === "echec") raison = "document_illisible";
      else if (global !== "pret") raison = "preparation_en_cours";
      else {
        const [modele, nomenclature] = await Promise.all([chargerModele(eq.equipment_model_id), chargerNomenclature(eq.equipment_model_id)]);
        const consigne = consigneQuestion(parDoc, modele, nomenclature, "x".repeat(DEMANDE_MAX));
        reserve = consigne.creditsMax;
        if (!consigne.documents.length) raison = "document_illisible";
        else if (solde < reserve) raison = "credits_epuises";
      }
      return ok({ palier, solde, estimation, reserve, documents, peutDemander: raison === null, raison });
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
      const identification = await identifier(doc);
      if (!identification.identite) {
        if (identification.raison === "trop_lourd") return refus("document_illisible");
        // Document déposé introuvable dans le stockage : sans contenu, pas d'empreinte, donc rien à marquer en base ;
        // l'écran le voit en échec (documentsEtTextes). Autre erreur de stockage : passagère.
        if (identification.raison === "introuvable") return ok({ statut: "echec", pages_faites: 0, nb_pages: null });
        return refus("ia_indisponible");
      }
      const id = identification.identite;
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
      /** Échec définitif (redevient préparable après 24 h, document_texte_prendre). */
      const echecDefinitif = async (erreur: string) => {
        const e = await avancer([], "echec", { erreur });
        if (e) return await repli(e);
        return ok({ statut: "echec", pages_faites: 0, nb_pages: null });
      };

      // Seule action qui télécharge le document (il faut ses octets pour le lire).
      let octets: Uint8Array;
      try { octets = await telecharger(doc.storage_path); } catch (e) {
        if (stockageIntrouvable(e)) {
          // Document relevé : le texte est COMMUN, mais le fichier téléchargé est la copie de CETTE org. Sa copie absente
          // ne dit rien du document pour les autres : rien n'est écrit sur la ligne commune (le bail expire), l'échec
          // ne vaut que pour cet appel. Document déposé : échec définitif de la ligne de l'org (repris après 24 h).
          if (issueFichierAbsent(id.portee) === "echec_appel") {
            console.error(`[ia-notice] préparation ${texteId} : copie du document relevé ${doc.id} absente pour cette org, ligne commune intacte`);
            return ok({ statut: "echec", pages_faites: 0, nb_pages: null });
          }
          return await echecDefinitif("fichier_introuvable");
        }
        if ((e as { tropLourd?: boolean })?.tropLourd === true) return await echecDefinitif("document_trop_lourd");
        console.error(`[ia-notice] préparation ${texteId} : stockage indisponible (${codeDe(e) ?? messageDe(e) ?? "erreur"})`);
        return refus("ia_indisponible");
      }
      let brutes: string[];
      try { brutes = await lirePdfTexte(octets); } catch {
        return await echecDefinitif("pdf_illisible");
      }
      if (!brutes.length) return await echecDefinitif("aucune_page");
      const choix = choisirMethode(brutes);
      const nbPages = brutes.length;
      const pagesTexte: PageTexte[] = choix.pages.flatMap((t, i) => (t ? [{ page: i + 1, texte: t }] : []));
      const deja = ligneDe(await lireTextes([id.empreinte]), id);
      const qualiteAvant = (deja?.qualite ?? {}) as Record<string, unknown>;
      const restantes = pagesRestantes(choix.pagesALire, deja?.pages ?? []);
      const nonTranscritesAvant = Number(qualiteAvant.pagesNonTranscrites ?? 0) || 0;
      /** `qualite` complète (document_texte_avancer la remplace en entier) : mesure du texte + compteurs. */
      const qualite = (o: { nonTranscrites: number; essais?: number; lotEssai?: number | null; abandon?: string | null }) => ({
        ...choix.qualite, pagesNonTranscrites: o.nonTranscrites,
        essais_sans_texte: o.essais ?? 0, lot_essai: o.lotEssai ?? null,
        ...((o.abandon ?? qualiteAvant.abandon) ? { abandon: o.abandon ?? qualiteAvant.abandon } : {}),
      });

      /**
       * Écrit le lot (pages transcrites ou abandonnées en pages vides) avec le texte lu, puis l'issue décidée par
       * issueDuLot : en_cours s'il reste des pages, pret si le document a une page de texte (lots précédents compris),
       * echec (`erreurSansTexte`) sinon. Compteur de délais remis à 0.
       */
      const terminerLot = async (ecrites: PageTexte[], vides: number, erreurSansTexte: string, abandon: string | null) => {
        const issue = issueDuLot({ restantes, ecrites, pagesTexte, deja: deja?.pages ?? [], erreurSansTexte });
        if (abandon) console.error(`[ia-notice] préparation ${texteId} : ${abandon}, ${vides} page(s) non transcrite(s)`);
        if (issue.statut === "echec") return await echecDefinitif(issue.erreur ?? erreurSansTexte);
        const e = await avancer([...pagesTexte, ...ecrites], issue.statut, {
          methode: choix.methode, qualite: qualite({ nonTranscrites: nonTranscritesAvant + vides, abandon }), nbPages,
        });
        if (e) return await repli(e);
        // Lot écrit, pages encore à lire : le bail est rendu, sinon l'appel suivant attendrait 3 minutes (recette R301).
        // Un échec ici ne défait rien : le bail expirera seul.
        if (issue.statut === "en_cours") {
          const { error: errLib } = await admin.rpc("document_texte_liberer", { p_id: texteId, p_jeton: jeton });
          if (errLib) console.error(`[ia-notice] bail non rendu pour ${texteId} (code ${errLib.code ?? "inconnu"})`);
        }
        return ok({ statut: issue.statut, pages_faites: nbPages - issue.resteApres.length, nb_pages: nbPages });
      };
      const pagesVides = (numeros: number[]): PageTexte[] => numeros.map((n) => ({ page: n, texte: "" }));

      if (!restantes.length) return await terminerLot([], 0, "aucun_texte", null);

      // Pages lues par l'image : un lot de PAGES_PAR_LOT, extrait dans un petit PDF (le fournisseur facture chaque page).
      // Le document entier ne part jamais (il peut être chiffré, et chaque appel le facturerait en entier).
      const lot = restantes.slice(0, PAGES_PAR_LOT);
      let pdfLot: Uint8Array;
      try {
        pdfLot = await extrairePages(octets, lot);
      } catch {
        // L'extraction échoue pour tout le PDF (et non pour ce lot) : toutes les pages restantes sont abandonnées.
        return await terminerLot(pagesVides(restantes), restantes.length, "pdf_illisible", "extraction_impossible");
      }
      const consigne = consigneTranscription(lot);

      // Le texte déjà lu est écrit avant l'appel : il renouvelle le bail (3 minutes) pour la durée de l'appel.
      const eAvant = await avancer(pagesTexte, "en_cours", {
        methode: choix.methode, nbPages,
        qualite: qualite({ nonTranscrites: nonTranscritesAvant, essais: Number(qualiteAvant.essais_sans_texte) || 0,
          lotEssai: (qualiteAvant.lot_essai as number | null | undefined) ?? null }),
      });
      if (eAvant) return await repli(eAvant);

      // Modèle DEMANDÉ : c'est lui qui est tarifé et journalisé (l'identifiant rendu par l'API peut être daté).
      const modele = USAGES.preparation_document.modele as string;
      const objet = { equipment_id: eq.id, equipment_model_id: eq.equipment_model_id };
      let reservation: string | null = null;
      if (id.portee === "organisation") {
        let r;
        try {
          r = await reserverCredits(admin, {
            orgId, userId, usage: "preparation_document", settings, objet,
            creditsMax: creditsMaxPreparation(lot.length, MAX_TOKENS_TRANSCRIPTION),
          });
        } catch (e) {
          // Objet hors de l'org ou membre inactif : un refus, pas une panne (le bail expire, rien n'est marqué).
          const code = codeRefusReservation(e);
          if (code) return refus(code);
          throw e;
        }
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
        modele, system: SYSTEM_TRANSCRIPTION, maxTokens: MAX_TOKENS_TRANSCRIPTION, garderPartiel: true,
        blocs: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: versBase64(pdfLot) } },
          { type: "text", text: consigne },
        ],
      });
      if (!appel.ok) {
        const codeErreur = appel.refus ? "refus_modele" : appel.delaiSansTexte ? "delai_sans_texte"
          : appel.statut === 400 ? "requete_refusee" : "ia_indisponible";
        if (reservation) await annulerCredits(admin, reservation, modele, appel.dureeMs, codeErreur, appel.usage);
        await journaliserCommun(appel.usage, appel.dureeMs, codeErreur);
        const decision = decisionApresEchec(appel);
        // Refus du contenu (modèle, 413, 422) : seules les pages DU LOT sont abandonnées, les autres lots continuent.
        if (decision === "abandonner_pages") return await terminerLot(pagesVides(lot), lot.length, "document_refuse", codeErreur);
        // Délai sans texte ou 400 (peut-être une erreur de configuration commune) : un essai raté de plus, abandon au 3ᵉ.
        if (decision === "compter_essai") {
          const compte = essaisSansTexte(qualiteAvant, lot);
          if (compte.abandonner) return await terminerLot(pagesVides(lot), lot.length, "document_refuse", codeErreur);
          const e = await avancer([], "en_cours", {
            methode: choix.methode, nbPages,
            qualite: qualite({ nonTranscrites: nonTranscritesAvant, essais: compte.essais, lotEssai: compte.lotEssai }),
          });
          if (e) return await repli(e);
        }
        // Panne passagère ou configuration (clé absente, 401 / 403) : rien n'est marqué en échec, le bail expire.
        return refus("ia_indisponible");
      }
      if (reservation) {
        try { await reglerCredits(admin, reservation, { modele, usage: appel.usage, dureeMs: appel.dureeMs }); } catch (e) {
          console.error(`[ia-notice] règlement de la préparation impossible (code ${codeDe(e) ?? "inconnu"})`);
        }
      }
      await journaliserCommun(appel.usage, appel.dureeMs, null);

      // Réponse coupée (max_tokens) ou abandonnée par délai (texte arrivé gardé) : la dernière page rendue est retirée.
      const complet = appel.stopReason !== "max_tokens" && appel.stopReason !== "delai";
      const lu = lireTranscription(appel.texte, lot, { complet });
      // Réponse complète : une page non rendue est notée vide (comptée, jamais inventée) pour ne pas la redemander sans fin.
      // Réponse coupée : les pages non rendues restent à lire ; si aucune ne l'a été, la première est notée vide.
      let vides = complet ? lu.manquantes : [];
      if (!complet && !lu.pages.length) vides = [lot[0]];
      return await terminerLot([...lu.pages, ...pagesVides(vides)], vides.length, "aucun_texte", null);
    }

    // ---------------------------------------------------------------- demander
    const demande = typeof body.demande === "string" ? body.demande.trim() : "";
    const interventionBrute = body.intervention_id;
    const interventionId = interventionBrute == null || interventionBrute === "" ? null : uuidOuVide(interventionBrute);
    if (interventionId === "") return refus("intervention_introuvable");

    const [modeleFab, proprietaire] = await Promise.all([
      chargerModele(eq.equipment_model_id),
      admin.from("majordhome_clients").select("first_name, last_name, company_name, phone, phone_secondary, email")
        .eq("project_id", eq.project_id as string).eq("org_id", orgId).maybeSingle(),
    ]);
    if (proprietaire.error) throw proprietaire.error;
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

    const parDoc = await documentsEtTextes(eq.id);
    if (!parDoc.length) return refus("sans_document");
    const global = etatPreparation(parDoc);
    if (global === "echec") return refus("document_illisible");
    if (global !== "pret") return refus("preparation_en_cours");

    const nomenclature = await chargerNomenclature(modeleId);
    const { documents, tronque, system, blocs, creditsMax } = consigneQuestion(parDoc, modeleFab, nomenclature, demande);
    if (!documents.length) return refus("document_illisible");
    if (!iaConfiguree()) {
      console.error("[ia-notice] ANTHROPIC_API_KEY absent");
      return refus("ia_indisponible");
    }

    // Modèle DEMANDÉ : tarifé et journalisé ; l'identifiant rendu par l'API (peut être daté) n'est que rangé.
    const modele = USAGES.question_notice.modele as string;
    let reservation;
    try {
      reservation = await reserverCredits(admin, {
        orgId, userId, usage: "question_notice", settings, creditsMax,
        objet: { equipment_id: eq.id, equipment_model_id: modeleId, intervention_id: interventionId },
      });
    } catch (e) {
      const code = codeRefusReservation(e);
      if (code) return refus(code);
      throw e;
    }
    if (!reservation.ok) return refus("credits_epuises", { solde: reservation.solde });

    const appel = await appelerClaude({ modele, system, blocs, outil: OUTIL_REPONSE, maxTokens: MAX_TOKENS_QUESTION });
    if (!appel.ok) {
      await annulerCredits(admin, reservation.id, modele, appel.dureeMs, appel.refus ? "refus_modele" : "ia_indisponible", appel.usage);
      return refus("ia_indisponible");
    }
    const verif = verifierReponse(appel.entree, { documents, nomenclature });
    if (!verif.ok) {
      // Format non respecté : rien débité, le texte rendu est montré tel quel (jamais avalé), rien n'est gardé.
      await annulerCredits(admin, reservation.id, modele, appel.dureeMs, "reponse_illisible", appel.usage);
      return refus("reponse_illisible", { brut: (verif.brut || appel.texte).slice(0, BRUT_MAX) });
    }
    try {
      await reglerCredits(admin, reservation.id, { modele, usage: appel.usage, dureeMs: appel.dureeMs });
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
      // La question est réglée : la réponse est rendue (non gardée) plutôt qu'une erreur qui ferait repayer au réessai.
      console.error(`[ia-notice] réponse non gardée (code ${errRanger.code ?? "inconnu"}, ${errRanger.message ?? ""})`);
      return ok({ question_id: null, reponse });
    }
    return ok({ question_id: questionId, reponse });
  } catch (e) {
    // Le code Postgres / PostgREST quand il existe (jamais la demande, le client ni une clé).
    const code = codeDe(e);
    console.error(`[ia-notice] ${action || "?"}${code ? ` (code ${code})` : ""} : ${sanitizeError(e, "erreur interne")}`);
    return jsonResponse({ error: sanitizeError(e, "erreur interne") }, 500, req);
  }
});
