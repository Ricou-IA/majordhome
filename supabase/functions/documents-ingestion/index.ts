// ============================================================================
// documents-ingestion — ingestion en tâche de fond de l'outil Documents (RAG)
// ============================================================================
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md § 5.4 et § 6.
// verify_jwt = false ; secret partagé. Actions (corps JSON `{ action }`) :
//   - traiter (MDH_CRON_SECRET, cron chaque minute) : purge les copies retirées, rattrape les documents sans source,
//     CLASSE les documents déposés à la main (type posé par le modèle d'après le début du texte, cf. classement.js),
//     puis prend les documents de la couche commune de priorité ≥ 1, un par un, et fait pour chacun : copie dans
//     l'espace commun → texte (préparation partagée avec ia-notice) → passages (découpage fixe) → vecteurs → prêt.
//     Aucune étape n'est commencée après BUDGET_MS : le document est rendu à la file, son progrès gardé.
//   - mesurer (MDH_CRON_SECRET ou MDH_IMPORT_SECRET) : compte, SANS appel payant, les pages à lire par l'image des
//     documents en attente et range l'estimation ; `etat` rend la file et le total estimé.
//   - vectoriser_question (idem) : vecteur et termes d'une question, pour le banc de recherche.
//   - identifier_relancer (idem, corps `{ limite }`) : remet en file d'identification des documents déjà identifiés ou
//     en échec (après un chargement de la référence commune) — rag_identification_relancer.
//   - enrichir_relancer (idem, corps `{ limite, marque? }`) : remet en file d'enrichissement des documents déjà enrichis
//     ou en échec, de cette marque si elle est donnée (après un chargement d'alarmes, de concepts ou d'alias) —
//     rag_enrichissement_relancer.
// Après les documents, `traiter` IDENTIFIE les documents communs au texte prêt (passe « identifier », identification.js) :
// de quel appareil parle chacun, d'après le chemin du fichier, la référence commune et une lecture par le modèle.
// Puis il ENRICHIT les documents communs identifiés (étape « enrichir », enrichissement.js) : cibles, alarmes, concepts,
// références et questions types de chaque passage, par lots de cinq passages, vecteurs des questions compris.
// Seule la couche commune est traitée (les autres attendent une décision). La plateforme paie : rien n'est réservé,
// chaque appel est journalisé (ia_usages, 0 crédit) au nom de l'entreprise qui a apporté le document.
// Les règles sont dans src/lib/documents/*.js (copiées dans _shared/documents/) : cette edge ne décide rien.

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requireSharedSecret, jsonResponse, getAdminClient, sanitizeError } from "../_shared/auth.ts";
import { appelerClaude, detailsAppel } from "../_shared/ia.ts";
import type { ResultatClaude } from "../_shared/ia.ts";
import { lirePdfTexte } from "../_shared/ia.ts";
import { choisirMethode } from "../_shared/ia/lisibilite.js";
import { preparerUnLot } from "../_shared/ia/preparationDocument.ts";
import { OCTETS_MAX, stockageIntrouvable } from "../ia-notice/gardes.js";
import { decouperDocument } from "../_shared/documents/decoupage.js";
import { signatureTexte } from "../_shared/documents/signature.js";
import { COUCHES_TRAITEES, cheminCopieCommune, enLots, estimationDuDocument, etapeSuivante, lignesDePassages, resumeEstimations } from "../_shared/documents/ingestion.js";
import { extraireTermes, requeteMots } from "../_shared/documents/motsCles.js";
import { DECOUPAGE, MODELE_VECTEURS_ACTIF } from "../_shared/documents/reglages.js";
import { ErreurVecteurs, vectoriser } from "../_shared/documents/vecteurs.ts";
import { CLASSEMENT, OUTIL_CLASSEMENT, SYSTEME_CLASSEMENT, blocsClassement } from "../_shared/documents/classement.js";
import { OUTIL_IDENTIFICATION, SYSTEME_IDENTIFICATION } from "../_shared/documents/identification.js";
import { ENRICHISSEMENT, OUTIL_ENRICHISSEMENT, SYSTEME_ENRICHISSEMENT } from "../_shared/documents/enrichissement.js";
import { classerDocuments } from "./classement.js";
import { IDENTIFICATION, budgetIdentification, identifierDocuments } from "./identification.js";
import { enrichirDocuments } from "./enrichissement.js";
import type { BilanEnrichissement } from "./enrichissement.js";

/** Aucune étape sans modèle n'est commencée au-delà (l'edge est coupée à 150 s). */
const BUDGET_MS = 90_000;
/**
 * Aucune lecture par l'image n'est commencée au-delà : l'appel au modèle peut durer 120 s (DELAI_IA_MS) et l'edge est
 * coupée à 150 s. Un lot coupé en plein appel serait payé sans être écrit ni journalisé, puis refait.
 * 15 + 120 = 135 s : il reste de quoi écrire le lot et le journaliser même quand l'appel va au bout de son délai.
 */
const BUDGET_LECTURE_MS = 15_000;
/**
 * Aucun classement n'est commencé au-delà. Même raison que BUDGET_LECTURE_MS : un appel au modèle peut durer 120 s
 * et l'edge est coupée à 150 s (20 + 120 = 140 s). Un classement dure d'ordinaire une à trois secondes.
 */
const BUDGET_CLASSEMENT_MS = 20_000;
/** Compartiment des fichiers déposés par les entreprises (documents d'appareil). */
const BUCKET_DEPOTS = "product-documents";
/** Documents vus par passage, au plus (mémoire : chaque PDF est chargé en entier). */
const DOCUMENTS_PAR_PASSAGE = 10;
const BUCKET_COMMUN = "documents-communs";
const LOTS_PAR_DOCUMENT_MAX = 60;
const VECTEURS_PAR_ECRITURE = 50;

type Pris = {
  id: string; empreinte: string; couche: string; org_id: string | null; apporte_par_org: string | null;
  source_bucket: string; source_path: string; storage_path: string | null; titre: string; document_type: string;
  jeton: string; generation: number;
};
type Issue = "pret" | "echec" | "rendu" | "bail_perdu" | "doublon";

const codeDe = (e: unknown): string | null =>
  e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null;
const bailPerdu = (e: unknown): boolean => codeDe(e) === "55000";

/**
 * Organisation de lecture des textes et du journal d'un document : celle qui l'a apporté (jamais une org prise au
 * hasard, core.organizations est partagée avec d'autres applications) ; un dépôt de l'éditeur n'en a pas : secret
 * MDH_EDITEUR_ORG_ID. Null = ni l'un ni l'autre (le document n'est pas lu).
 */
function orgDeJournal(doc: { apporte_par_org: string | null }): string | null {
  return doc.apporte_par_org ?? (Deno.env.get("MDH_EDITEUR_ORG_ID") || null);
}

function secretValide(req: Request, noms: string[]): Response | null {
  let refus: Response | null = null;
  for (const nom of noms) {
    const valeur = Deno.env.get(nom) || "";
    if (!valeur) continue;
    refus = requireSharedSecret(req, valeur, nom);
    if (!refus) return null;
  }
  return refus ?? jsonResponse({ error: "secret non configuré" }, 500);
}

/**
 * La copie commune existe-t-elle encore ? (true / false / null = stockage indisponible.) Une copie peut avoir été
 * purgée par un passage concurrent : on la refait plutôt que d'échouer sur un chemin mort.
 */
async function copiePresente(admin: SupabaseClient, chemin: string): Promise<boolean | null> {
  const { data, error } = await admin.storage.from(BUCKET_COMMUN).info(chemin);
  if (data && !error) return true;
  return stockageIntrouvable(error) ? false : null;
}

async function telecharger(admin: SupabaseClient, bucket: string, chemin: string): Promise<Uint8Array> {
  const { data, error } = await admin.storage.from(bucket).download(chemin);
  if (error || !data) throw error ?? new Error("document introuvable dans le stockage");
  if (data.size > OCTETS_MAX) throw Object.assign(new Error("document trop lourd"), { tropLourd: true });
  return new Uint8Array(await data.arrayBuffer());
}

/** Un document, de bout en bout ou jusqu'au budget. Ne lève que sur une erreur de base inattendue. */
async function traiterDocument(
  admin: SupabaseClient, doc: Pris, tempsRestant: () => number, tempsLecture: () => number,
): Promise<{ issue: Issue; raison?: string; pagesNonTranscrites?: number }> {
  let cout = 0;
  const lectureAuDepart = tempsLecture();
  let lotsFaits = 0;
  const terminer = async (statut: "en_cours" | "en_attente" | "pret" | "echec", extra: { erreur?: string; chemin?: string | null } = {}) => {
    const { error } = await admin.rpc("rag_document_terminer", {
      p_document_id: doc.id, p_jeton: doc.jeton, p_statut: statut, p_generation: statut === "pret" ? doc.generation : null,
      p_erreur: extra.erreur ?? null, p_cout_usd: cout, p_storage_path: extra.chemin ?? null,
      p_decoupage_version: statut === "pret" ? DECOUPAGE.version : null,
      p_vecteurs_modele: statut === "pret" ? MODELE_VECTEURS_ACTIF.cle : null,
    });
    if (error) throw error;
    cout = 0; // le coût est cumulé en base à chaque appel réussi
  };
  const echec = async (raison: string): Promise<{ issue: Issue; raison: string }> => { await terminer("echec", { erreur: raison }); return { issue: "echec", raison }; };
  // La raison d'un rendu est notée en base (colonne erreur) : « budget » = suite normale, toute autre = panne
  // passagère, comptée et repoussée (rag_document_terminer).
  const rendre = async (raison: string): Promise<{ issue: Issue; raison: string }> => { await terminer("en_attente", { erreur: raison }); return { issue: "rendu", raison }; };

  try {
    if (etapeSuivante({ couche: doc.couche, copieCommune: true, texte: "absent" }) === "ignorer") return await rendre("couche_non_traitee");
    // Org de lecture des textes et du journal (orgDeJournal) : un dépôt de l'éditeur passe par MDH_EDITEUR_ORG_ID.
    const org = orgDeJournal(doc);
    if (!org) return await echec("sans_organisation");

    // ── Copie dans l'espace commun (une fois) : c'est elle qu'on lit, qu'on cite et qu'on ouvre.
    let copie = doc.storage_path;
    if (copie) {
      const presente = await copiePresente(admin, copie);
      if (presente === null) return await rendre("stockage_indisponible");
      if (presente === false) {
        console.error(`[documents-ingestion] ${doc.id} : copie commune disparue, refaite`);
        await terminer("en_cours", { chemin: "" });
        copie = null;
      }
    }
    if (!copie) {
      const chemin = cheminCopieCommune(doc.empreinte);
      if (!chemin) return await echec("empreinte_invalide");
      let octets: Uint8Array;
      try { octets = await telecharger(admin, doc.source_bucket, doc.source_path); } catch (e) {
        if (stockageIntrouvable(e)) return await echec("fichier_introuvable");
        if ((e as { tropLourd?: boolean })?.tropLourd === true) return await echec("document_trop_lourd");
        console.error(`[documents-ingestion] ${doc.id} : stockage indisponible (${codeDe(e) ?? "erreur"})`);
        return await rendre("stockage_indisponible");
      }
      const { error: errCopie } = await admin.storage.from(BUCKET_COMMUN).upload(chemin, octets, { contentType: "application/pdf", upsert: true });
      if (errCopie) {
        console.error(`[documents-ingestion] ${doc.id} : copie commune impossible (${codeDe(errCopie) ?? errCopie.message ?? "erreur"})`);
        return await rendre("copie_impossible");
      }
      copie = chemin;
      await terminer("en_cours", { chemin });
    }

    // ── Texte : préparation partagée avec ia-notice, lot par lot (lecture par l'image payée par la plateforme).
    for (let tour = 0; ; tour += 1) {
      if (tour >= LOTS_PAR_DOCUMENT_MAX) return await rendre("trop_de_lots");
      if (tempsRestant() <= 0) return await rendre("budget");
      const r = await preparerUnLot(admin, {
        empreinte: doc.empreinte, portee: "commun", orgLecture: org, orgTexte: null,
        bucket: BUCKET_COMMUN, storagePath: copie, documentId: doc.id, journal: "documents-ingestion", credits: null,
        peutLireParImage: () => tempsLecture() > 0,
        journaliserCommun: async (modele, usage, dureeMs, codeErreur) => {
          const details = detailsAppel(modele, usage, dureeMs, codeErreur);
          cout += details.cout_usd ?? 0;
          const { error } = await admin.rpc("ia_usage_journaliser", { p_org_id: org, p_user_id: null, p_usage: "preparation_document", p_details: details });
          if (error) console.error(`[documents-ingestion] journal de préparation impossible (code ${error.code ?? "inconnu"})`);
        },
      });
      if (r.issue === "refus") {
        // « budget » sans un seul lot écrit, pour un document pris en tout début de passage : il ne tiendra jamais
        // dans le temps d'un passage (téléchargement et analyse trop longs). Rendu avec une raison COMPTÉE, pour
        // finir en échec visible au lieu de revenir « budget » à chaque passage, pour toujours et sans trace.
        if (r.code === "budget" && lotsFaits === 0 && lectureAuDepart > BUDGET_LECTURE_MS - 5_000) return await rendre("budget_sans_progres");
        return await rendre(r.code);
      }
      if (r.statut === "pret") break;
      // Relecture du PDF faite et décision enregistrée : le lot attend le passage suivant (temps de calcul, 2026-12-08).
      if (r.decisionSeule) return await rendre("budget");
      // « echec » sans ligne en échec = la copie vient de disparaître : on la refera au passage suivant.
      if (r.statut === "echec" && (await copiePresente(admin, copie)) === false) {
        await terminer("en_cours", { chemin: "" });
        return await rendre("copie_disparue");
      }
      if (r.statut === "echec") return await echec("texte_illisible");
      // « en cours » sans avancement chiffré : un autre processus prépare ce texte (bail). On repassera.
      if (r.statut === "en_cours" && r.pagesFaites === null) return await rendre("texte_occupe");
      lotsFaits += 1;
      await terminer("en_cours"); // prolonge le bail du document entre deux lots
    }

    // ── Passages : découpage fixe du texte vérifié.
    if (tempsRestant() <= 0) return await rendre("budget");
    const { data: textes, error: errTextes } = await admin.rpc("document_textes_lire", { p_empreintes: [doc.empreinte], p_org_id: org });
    if (errTextes) throw errTextes;
    const ligne = (Array.isArray(textes) ? textes : []).find((l: { empreinte?: string; portee?: string; statut?: string }) =>
      l.empreinte === doc.empreinte && l.portee === "commun" && l.statut === "pret") as
      { pages?: Array<{ page: number; texte: string }>; qualite?: { pagesNonTranscrites?: number } | null } | undefined;
    if (!ligne) return await rendre("texte_absent");
    // Pages abandonnées par la préparation (extraction impossible, refus du modèle) : le document sera « prêt » sans
    // elles. Ce n'est pas caché : le nombre part au journal du passage (rag_ingestion_runs) et dans les journaux.
    const pagesNonTranscrites = Number(ligne.qualite?.pagesNonTranscrites ?? 0) || 0;
    if (pagesNonTranscrites > 0) console.error(`[documents-ingestion] ${doc.id} : ${pagesNonTranscrites} page(s) non transcrite(s), document prêt sans elles`);
    const pages = [...(ligne.pages ?? [])].sort((a, b) => a.page - b.page);
    // Même texte déjà ingéré : la RPC marque ce document doublon et libère son bail elle-même. Retour immédiat, sans
    // terminer ni rendre (ils réécriraient le statut) ; aucun contenu au journal.
    const signature = await signatureTexte(pages);
    const { data: signe, error: errSigne } = await admin.rpc("rag_document_signer", { p_document_id: doc.id, p_jeton: doc.jeton, p_signature: signature });
    if (errSigne) throw errSigne;
    if (signe?.etat === "doublon") {
      console.error(`[documents-ingestion] ${doc.id} : doublon de ${signe.document_id}`);
      return { issue: "doublon", raison: "doublon" };
    }
    // Mentions répétées de la source du document (tampon d'abonné, avant-propos commun) : retirées des premières pages.
    // Une lecture en échec n'est pas remplacée par « aucune mention » (le tampon partirait dans les passages).
    const { data: mentions, error: errMentions } = await admin.rpc("rag_mentions_document", { p_document_id: doc.id });
    if (errMentions) throw errMentions;
    const lignes = lignesDePassages(
      decouperDocument({ titre: doc.titre, pages }, { mentions: Array.isArray(mentions) ? mentions : [] }),
      () => crypto.randomUUID(),
    );
    if (!lignes.length) return await echec("aucun_texte");
    for (const [i, lot] of enLots(lignes).entries()) {
      const { error } = await admin.rpc("rag_passages_ecrire", {
        p_document_id: doc.id, p_jeton: doc.jeton, p_generation: doc.generation, p_passages: lot, p_remplacer: i === 0,
      });
      if (error) throw error;
    }

    // ── Vecteurs du modèle actif.
    const debutVecteurs = performance.now();
    let calcul: { vecteurs: number[][]; jetons: number; coutUsd: number | null };
    try {
      calcul = await vectoriser(lignes.map((l) => l.contenu_indexe), MODELE_VECTEURS_ACTIF);
    } catch (e) {
      if (e instanceof ErreurVecteurs) {
        console.error(`[documents-ingestion] ${doc.id} : ${e.message}`);
        return e.passagere ? await rendre("vecteurs_indisponibles") : await echec("vecteurs_refuses");
      }
      throw e;
    }
    cout += calcul.coutUsd ?? 0;
    {
      const { error } = await admin.rpc("ia_usage_journaliser", {
        p_org_id: org, p_user_id: null, p_usage: "vecteurs_document",
        p_details: {
          cout_usd: calcul.coutUsd, fournisseur: MODELE_VECTEURS_ACTIF.fournisseur, modele: MODELE_VECTEURS_ACTIF.cle,
          jetons: { entree: calcul.jetons, sortie: 0, cache_ecriture: 0, cache_lecture: 0 },
          duree_ms: Math.round(performance.now() - debutVecteurs), code_erreur: null,
        },
      });
      if (error) console.error(`[documents-ingestion] journal des vecteurs impossible (code ${error.code ?? "inconnu"})`);
    }
    const avecVecteur = lignes.map((l, i) => ({ passage_id: l.id, embedding: calcul.vecteurs[i] }));
    for (const lot of enLots(avecVecteur, VECTEURS_PAR_ECRITURE)) {
      const { data: ecrits, error } = await admin.rpc("rag_vecteurs_ecrire", {
        p_document_id: doc.id, p_jeton: doc.jeton, p_modele: MODELE_VECTEURS_ACTIF.cle, p_dimension: MODELE_VECTEURS_ACTIF.dimension, p_lignes: lot,
      });
      if (error) throw error;
      // Un passage sans vecteur ne sortirait jamais par la recherche vectorielle : le document n'est pas dit « prêt ».
      if (Number(ecrits) !== lot.length) return await rendre("vecteurs_incomplets");
    }

    await terminer("pret", { chemin: copie });
    return { issue: "pret", pagesNonTranscrites };
  } catch (e) {
    // Bail perdu (un autre passage a repris le document) : rien à défaire, il suit son cours ailleurs.
    if (bailPerdu(e)) return { issue: "bail_perdu" };
    // Erreur inattendue : le document est RENDU avec sa raison (comptée, reprise repoussée) plutôt que laissé à
    // l'expiration de son bail, qui le ferait reprendre toutes les 3 minutes en repayant ce qui précède l'erreur.
    // Si ce rendu échoue lui aussi (ou si l'edge est tuée), rag_document_prendre compte les baux expirés et met le
    // document en échec à la troisième reprise.
    try { await terminer("en_attente", { erreur: `erreur_${codeDe(e) ?? "inattendue"}` }); } catch { /* filet : baux expirés comptés */ }
    throw e;
  }
}

/**
 * Étape de classement : branche les accès réels (RPC du serveur, stockage, modèle) sur `classerDocuments`. Le modèle ne
 * reçoit que le début du texte du PDF. La plateforme paie : chaque appel est journalisé à 0 crédit au nom de
 * l'entreprise qui a déposé le document. Ne lève jamais.
 */
async function classerLesDepots(
  admin: SupabaseClient, tempsRestant: () => number,
): Promise<{ vus: number; classes: number; echecs: number } | { erreur: string }> {
  try {
    return await classerDocuments({
      lister: async (limite: number) => {
        const { data, error } = await admin.rpc("equipment_documents_a_classer", { p_limite: limite });
        if (error) throw error;
        return (Array.isArray(data) ? data : []) as Array<{ id: string; org_id: string; storage_path: string; essais: number }>;
      },
      telecharger: async (chemin: string) => {
        try { return await telecharger(admin, BUCKET_DEPOTS, chemin); } catch (e) {
          if (stockageIntrouvable(e)) throw Object.assign(new Error("fichier introuvable"), { introuvable: true });
          throw e; // `tropLourd` posé par telecharger, sinon panne du stockage
        }
      },
      lireTexte: (octets: Uint8Array) => lirePdfTexte(octets),
      choisir: (pages: string[]) => {
        const choix = choisirMethode(pages);
        return { pages: choix.pages as string[], pagesALire: choix.pagesALire as number[] };
      },
      appeler: (extrait: string) => appelerClaude({
        modele: CLASSEMENT.modele, system: SYSTEME_CLASSEMENT, blocs: blocsClassement(extrait),
        outil: OUTIL_CLASSEMENT, maxTokens: CLASSEMENT.max_tokens,
      }),
      classer: async (id: string, type: string, trace: Record<string, unknown>) => {
        const { data, error } = await admin.rpc("equipment_document_classer", { p_id: id, p_type: type, p_classement: trace });
        if (error) throw error;
        return data === true;
      },
      rater: async (id: string, code: string) => {
        const { data, error } = await admin.rpc("equipment_document_classement_rate", { p_id: id, p_code: code });
        if (error) throw error;
        return data;
      },
      journaliser: async (orgId: string, resultat: unknown) => {
        const r = resultat as ResultatClaude;
        const details = detailsAppel(CLASSEMENT.modele, r.usage, r.dureeMs, r.ok ? null : "ia_indisponible");
        const { error } = await admin.rpc("ia_usage_journaliser", { p_org_id: orgId, p_user_id: null, p_usage: "classement_document", p_details: details });
        if (error) console.error(`[documents-ingestion] journal de classement impossible (code ${error.code ?? "inconnu"})`);
      },
      tempsRestant,
    });
  } catch (e) {
    console.error(`[documents-ingestion] classement : ${sanitizeError(e, "erreur inattendue")}`);
    return { erreur: codeDe(e) ?? "inattendue" };
  }
}

type BilanIdentification = { faits: number; a_valider: number; echecs: number; sans_organisation: number; cibles_ecartees: number };

/**
 * Passe « identifier » : branche les accès réels (RPC du serveur, modèle) sur `identifierDocuments`. Le modèle ne reçoit
 * que le début du texte vérifié et la liste des candidats de la référence. La plateforme paie : chaque appel est
 * journalisé à 0 crédit au nom de l'organisation de journal du document. Ne lève jamais.
 */
async function identifierLesDocuments(
  admin: SupabaseClient, budgetMs: number,
): Promise<(BilanIdentification & { message?: string }) | { erreur: string }> {
  type Reference = { alias: Array<{ nature: string; cible: string; texte_cle: string }>; candidats: Array<{ nature: string; cle: string; libelle: string; alias: string[]; est_famille?: boolean }> };
  const cache = new Map<string, Reference>();
  const reference = async (marque: string | null): Promise<Reference> => {
    const cle = marque ?? "";
    const deja = cache.get(cle);
    if (deja) return deja;
    const { data, error } = await admin.rpc("ref_candidats", { p_marque: marque });
    if (error) throw error;
    const r = (data ?? {}) as { alias?: unknown; candidats?: unknown; tronque?: boolean };
    if (r.tronque === true) console.error(`[documents-ingestion] identification : candidats tronqués à 2 000 (marque ${marque ?? "aucune"})`);
    const v: Reference = {
      alias: (Array.isArray(r.alias) ? r.alias : []) as Reference["alias"],
      candidats: (Array.isArray(r.candidats) ? r.candidats : []) as Reference["candidats"],
    };
    cache.set(cle, v);
    return v;
  };
  try {
    const bilan: BilanIdentification = await identifierDocuments({
      prendre: async (limite: number) => {
        const { data, error } = await admin.rpc("rag_identification_prendre", { p_limite: limite });
        if (error) throw error;
        return (Array.isArray(data) ? data : []) as Array<{
          id: string; empreinte: string; couche: string; apporte_par_org: string | null; titre: string; document_type: string;
          marque: string | null; indice: { chemin?: string; marque?: string } | null; origine: string; jeton: string; rattachements: string[];
        }>;
      },
      lireTexte: async (empreinte: string, org: string) => {
        const { data, error } = await admin.rpc("document_textes_lire", { p_empreintes: [empreinte], p_org_id: org });
        if (error) throw error;
        const ligne = (Array.isArray(data) ? data : []).find((l: { empreinte?: string; portee?: string; statut?: string }) =>
          l.empreinte === empreinte && l.portee === "commun" && l.statut === "pret") as { pages?: Array<{ page: number; texte: string }> } | undefined;
        return ligne ? [...(ligne.pages ?? [])].sort((a, b) => a.page - b.page) : null;
      },
      alias: async (marque: string | null) => (await reference(marque)).alias,
      candidats: async (marque: string | null) => (await reference(marque)).candidats,
      appeler: (blocs: Array<{ type: "text"; text: string }>) => appelerClaude({
        modele: IDENTIFICATION.modele, system: SYSTEME_IDENTIFICATION, blocs, outil: OUTIL_IDENTIFICATION, maxTokens: IDENTIFICATION.max_tokens,
      }),
      ecrire: async (id: string, jeton: string, r: { type: string | null; cibles: unknown[]; noms_inconnus: unknown[] }) => {
        const { data, error } = await admin.rpc("rag_identification_ecrire", {
          p_document_id: id, p_jeton: jeton, p_type: r.type, p_cibles: r.cibles, p_noms_inconnus: r.noms_inconnus,
        });
        if (error) {
          console.error(`[documents-ingestion] identification ${id} : écriture refusée (code ${error.code ?? "inconnu"}${error.message ? `, ${error.message}` : ""})`);
          throw error;
        }
        return data;
      },
      rendre: async (id: string, jeton: string) => {
        const { data, error } = await admin.rpc("rag_identification_rendre", { p_document_id: id, p_jeton: jeton });
        if (error) throw error;
        return data;
      },
      journaliser: async (org: string, resultat: unknown) => {
        const r = resultat as ResultatClaude;
        const details = detailsAppel(IDENTIFICATION.modele, r.usage, r.dureeMs, r.ok ? null : "ia_indisponible");
        const { error } = await admin.rpc("ia_usage_journaliser", { p_org_id: org, p_user_id: null, p_usage: "identification_document", p_details: details });
        if (error) console.error(`[documents-ingestion] journal d'identification impossible (code ${error.code ?? "inconnu"})`);
      },
      orgDeJournal,
    }, { budgetMs });
    if (bilan.sans_organisation > 0) {
      // Un seul message par passage (le document n'est ni lu ni mis en échec : son essai est rendu).
      const message = `MDH_EDITEUR_ORG_ID absent : ${bilan.sans_organisation} document(s) de l'éditeur non identifié(s)`;
      console.error(`[documents-ingestion] ${message}`);
      return { ...bilan, message };
    }
    return bilan;
  } catch (e) {
    console.error(`[documents-ingestion] identification : ${sanitizeError(e, "erreur inattendue")}`);
    return { erreur: codeDe(e) ?? "inattendue" };
  }
}

/**
 * Étape « enrichir » : branche les accès réels (RPC du serveur, modèle, vecteurs) sur `enrichirDocuments`. Le modèle ne
 * reçoit que la liste des candidats du document et le texte de ses passages (couche commune). La plateforme paie :
 * chaque appel est journalisé à 0 crédit (usage enrichissement_passages ; vecteurs des questions : vecteurs_document)
 * au nom de l'organisation de journal du document. Ne lève jamais.
 */
async function enrichirLesDocuments(admin: SupabaseClient, debutEdge: number): Promise<BilanEnrichissement | { erreur: string }> {
  const rpc = async (nom: string, params: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(nom, params);
    if (error) {
      // Le message de la base porte le refus nommé (jeton_invalide, passage_etranger…) : enrichissement.js le lit.
      console.error(`[documents-ingestion] enrichissement : ${nom} refusée (code ${error.code ?? "inconnu"}${error.message ? `, ${error.message}` : ""})`);
      throw error;
    }
    return data;
  };
  try {
    const bilan = await enrichirDocuments({
      prendre: async (limite: number) => {
        const data = await rpc("rag_enrichissement_prendre", { p_limite: limite });
        return (Array.isArray(data) ? data : []) as Array<{
          id: string; jeton: string; generation: number; empreinte: string; marque: string | null; essais: number; apporte_par_org: string | null;
        }>;
      },
      candidats: (documentId: string) => rpc("ref_candidats_document", { p_document_id: documentId }),
      passages: async (documentId: string, jeton: string) => {
        const data = await rpc("rag_enrichissement_passages", { p_document_id: documentId, p_jeton: jeton });
        return (Array.isArray(data) ? data : []) as Array<{ id: string; ordre: number; contenu: string }>;
      },
      appeler: (blocs: Array<Record<string, unknown>>) => appelerClaude({
        modele: ENRICHISSEMENT.modele, system: SYSTEME_ENRICHISSEMENT, blocs, outil: OUTIL_ENRICHISSEMENT,
        maxTokens: ENRICHISSEMENT.max_tokens, delaiMs: ENRICHISSEMENT.delai_appel_ms,
      }),
      cout: (resultat: unknown) => {
        const r = resultat as ResultatClaude;
        return detailsAppel(ENRICHISSEMENT.modele, r?.usage ?? null, r?.dureeMs ?? 0).cout_usd;
      },
      vectoriser: async (textes: string[], org: string, delaiMs: number) => {
        const debut = performance.now();
        let calcul: { vecteurs: number[][]; jetons: number; coutUsd: number | null };
        try {
          calcul = await vectoriser(textes, MODELE_VECTEURS_ACTIF, { delaiMs });
        } catch (e) {
          if (e instanceof ErreurVecteurs) console.error(`[documents-ingestion] enrichissement : ${e.message}`);
          throw e;
        }
        const { error } = await admin.rpc("ia_usage_journaliser", {
          p_org_id: org, p_user_id: null, p_usage: "vecteurs_document",
          p_details: {
            cout_usd: calcul.coutUsd, fournisseur: MODELE_VECTEURS_ACTIF.fournisseur, modele: MODELE_VECTEURS_ACTIF.cle,
            jetons: { entree: calcul.jetons, sortie: 0, cache_ecriture: 0, cache_lecture: 0 },
            duree_ms: Math.round(performance.now() - debut), code_erreur: null,
          },
        });
        if (error) console.error(`[documents-ingestion] journal des vecteurs de questions impossible (code ${error.code ?? "inconnu"})`);
        return calcul;
      },
      ecrireCibles: (id: string, jeton: string, generation: number, lignes: Array<Record<string, unknown>>) =>
        rpc("rag_passage_cibles_ecrire", { p_document_id: id, p_jeton: jeton, p_generation: generation, p_lignes: lignes }),
      ecrireLot: async (id: string, jeton: string, generation: number, lignes: Array<Record<string, unknown>>, noms: Array<Record<string, unknown>>) =>
        ((await rpc("rag_enrichissement_ecrire_lot", {
          p_document_id: id, p_jeton: jeton, p_generation: generation, p_lignes: lignes, p_noms_inconnus: noms,
        })) ?? {}) as { lignes?: number; propositions?: number; alarmes_sans_carte?: number; questions?: Array<{ id: string; passage_id: string; ordre: number }> },
      ecrireVecteursQuestions: (id: string, jeton: string, lignes: Array<{ question_id: string; embedding: number[] }>) =>
        rpc("rag_question_vecteurs_ecrire", {
          p_document_id: id, p_jeton: jeton, p_modele: MODELE_VECTEURS_ACTIF.cle, p_dimension: MODELE_VECTEURS_ACTIF.dimension, p_lignes: lignes,
        }),
      terminer: (id: string, jeton: string, issue: "faite" | "echec", raison: string | null, version: number) =>
        rpc("rag_enrichissement_terminer", { p_document_id: id, p_jeton: jeton, p_issue: issue, p_raison: raison, p_version: version }),
      rendre: (id: string, jeton: string, compte: boolean) =>
        rpc("rag_enrichissement_rendre", { p_document_id: id, p_jeton: jeton, p_compte: compte }),
      journaliser: async (org: string, resultat: unknown) => {
        const r = resultat as ResultatClaude;
        const details = detailsAppel(ENRICHISSEMENT.modele, r.usage, r.dureeMs, r.ok ? null : "ia_indisponible");
        const { error } = await admin.rpc("ia_usage_journaliser", { p_org_id: org, p_user_id: null, p_usage: "enrichissement_passages", p_details: details });
        if (error) console.error(`[documents-ingestion] journal d'enrichissement impossible (code ${error.code ?? "inconnu"})`);
      },
      orgDeJournal,
      editeurConfigure: Boolean(Deno.env.get("MDH_EDITEUR_ORG_ID")),
    }, { debutEdge });
    if (bilan.sans_org_editeur) {
      console.error("[documents-ingestion] MDH_EDITEUR_ORG_ID absent : enrichissement suspendu (aucun document pris)");
    }
    return bilan;
  } catch (e) {
    console.error(`[documents-ingestion] enrichissement : ${sanitizeError(e, "erreur inattendue")}`);
    return { erreur: codeDe(e) ?? "inattendue" };
  }
}

async function actionTraiter(admin: SupabaseClient) {
  const debut = Date.now();
  const tempsRestant = () => BUDGET_MS - (Date.now() - debut);
  const tempsLecture = () => BUDGET_LECTURE_MS - (Date.now() - debut);
  const detail: Array<{ id: string; issue: string; raison?: string; pages_non_transcrites?: number }> = [];
  let erreurs = 0;

  // Copies de l'espace commun dont le document a été retiré.
  const { data: aPurger, error: errPurge } = await admin.rpc("rag_copies_purger", { p_supprimees: null, p_limite: 50 });
  if (errPurge) console.error(`[documents-ingestion] liste des copies à purger illisible (code ${errPurge.code ?? "inconnu"})`);
  const chemins = (Array.isArray(aPurger) ? aPurger : []) as string[];
  if (chemins.length) {
    const { error } = await admin.storage.from(BUCKET_COMMUN).remove(chemins);
    if (error) console.error(`[documents-ingestion] purge des copies impossible (${codeDe(error) ?? "erreur"})`);
    else {
      const { error: errNote } = await admin.rpc("rag_copies_purger", { p_supprimees: chemins, p_limite: 1 });
      if (errNote) console.error(`[documents-ingestion] purge faite mais non notée (code ${errNote.code ?? "inconnu"}) : elle sera rejouée`);
    }
  }
  // Documents d'appareil sans ligne de source (déclencheur en échec).
  const { data: rattrapes, error: errRattrapage } = await admin.rpc("rag_rattraper_sources", { p_limite: 200 });
  if (errRattrapage) console.error(`[documents-ingestion] rattrapage impossible (code ${errRattrapage.code ?? "inconnu"})`);

  // Documents déposés à classer : avant l'ingestion (un document classé « de produit » entre dans la file par le
  // déclencheur de changement de type, et sera pris dans ce même passage s'il reste du temps). Une panne de l'étape
  // entière est notée et n'empêche jamais l'ingestion.
  const classement = await classerLesDepots(admin, () => BUDGET_CLASSEMENT_MS - (Date.now() - debut));

  while (tempsRestant() > 0) {
    const { data, error } = await admin.rpc("rag_document_prendre", { p_couches: COUCHES_TRAITEES, p_limite: 1 });
    if (error) throw error;
    const doc = (Array.isArray(data) ? data[0] : null) as Pris | null;
    if (!doc) break;
    try {
      const r = await traiterDocument(admin, doc, tempsRestant, tempsLecture);
      detail.push({ id: doc.id, issue: r.issue, raison: r.raison, ...(r.pagesNonTranscrites ? { pages_non_transcrites: r.pagesNonTranscrites } : {}) });
      if (r.issue === "echec") erreurs += 1;
      // Rendu pour une panne : repoussé de plusieurs minutes, la boucle passe au suivant (une panne sur un document
      // ne bloque pas les autres). Rendu « budget » : le temps de ce passage est épuisé pour lui, et il redevient
      // prenable 20 s plus tard — on s'arrête là, sinon il serait retéléchargé dans le même passage.
      if (r.issue === "rendu" && r.raison === "budget") break;
      if (detail.length >= DOCUMENTS_PAR_PASSAGE) break;
    } catch (e) {
      erreurs += 1;
      detail.push({ id: doc.id, issue: "erreur", raison: codeDe(e) ?? "inattendue" });
      console.error(`[documents-ingestion] ${doc.id} : ${sanitizeError(e, "erreur inattendue")}`);
      // Le bail expirera seul (3 min) : le document sera repris.
      break;
    }
  }

  // Identification des documents communs au texte prêt, après les documents. Aucun appel n'est commencé plus de 20 s
  // après le DÉBUT de l'edge (même raison que BUDGET_CLASSEMENT_MS : 20 + 120 = 140 s < 150 s) : un passage chargé
  // n'identifie rien, le cron revient quand l'ingestion est faite. Une panne de la passe est notée, n'efface rien.
  const identification = await identifierLesDocuments(admin, budgetIdentification(debut, Date.now()));

  // Enrichissement des passages des documents communs identifiés, après l'identification. Aucun lot n'est commencé plus
  // de ENRICHISSEMENT.budget_depart_ms (100 s) après le DÉBUT de l'edge, chaque appel au modèle est borné à
  // delai_appel_ms (40 s) : 100 + 40 = 140 s < 150 s. Plafond de coût par passage : plafond_usd_par_passage.
  const enrichissement = await enrichirLesDocuments(admin, debut);

  const traites = detail.filter((d) => d.issue === "pret").length;
  const doublons = detail.filter((d) => d.issue === "doublon").length;
  const { error: errJournal } = await admin.rpc("rag_ingestion_noter", {
    p_debut: new Date(debut).toISOString(), p_traites: traites, p_erreurs: erreurs,
    p_detail: { documents: detail, doublons, purges: chemins.length, rattrapes: rattrapes ?? 0, classement, identification, enrichissement, duree_ms: Date.now() - debut },
  });
  if (errJournal) console.error(`[documents-ingestion] journal du passage impossible (code ${errJournal.code ?? "inconnu"})`);
  return { traites, doublons, erreurs, vus: detail.length, purges: chemins.length, rattrapes: rattrapes ?? 0, classement, identification, enrichissement };
}

async function actionIdentifierRelancer(admin: SupabaseClient, limite: unknown) {
  const n = Number.isInteger(limite) && (limite as number) > 0 ? (limite as number) : 200;
  const { data, error } = await admin.rpc("rag_identification_relancer", { p_limite: n });
  if (error) throw error;
  return { relances: Number(data ?? 0) };
}

async function actionEnrichirRelancer(admin: SupabaseClient, limite: unknown, marque: unknown) {
  const n = Number.isInteger(limite) && (limite as number) > 0 ? (limite as number) : 200;
  const m = typeof marque === "string" && marque.trim() ? marque.trim().slice(0, 100) : null;
  const { data, error } = await admin.rpc("rag_enrichissement_relancer", { p_limite: n, p_marque: m });
  if (error) throw error;
  return { relances: Number(data ?? 0) };
}

async function actionMesurer(admin: SupabaseClient) {
  const debut = Date.now();
  let mesures = 0;
  let echecs = 0;
  while (Date.now() - debut < BUDGET_MS) {
    const { data, error } = await admin.rpc("rag_documents_a_mesurer", { p_limite: 5 });
    if (error) throw error;
    const docs = (Array.isArray(data) ? data : []) as Array<{ id: string; source_bucket: string; source_path: string }>;
    if (!docs.length) break;
    for (const d of docs) {
      let estimation: Record<string, unknown>;
      try {
        const octets = await telecharger(admin, d.source_bucket, d.source_path);
        const brutes = await lirePdfTexte(octets);
        const choix = choisirMethode(brutes);
        const aLire = new Set(choix.pagesALire as number[]);
        const caracteres = (choix.pages as string[]).reduce((n, t, i) => n + (aLire.has(i + 1) ? 0 : String(t ?? "").length), 0);
        // Une page lue par l'image rendra du texte à vectoriser : on compte la taille moyenne d'une page lisible.
        const lisibles = brutes.length - aLire.size;
        const moyenne = lisibles > 0 ? caracteres / lisibles : 1200;
        estimation = estimationDuDocument({ nbPages: brutes.length, pagesALire: aLire.size, caracteres: caracteres + aLire.size * moyenne });
        mesures += 1;
      } catch (e) {
        estimation = { erreur: stockageIntrouvable(e) ? "fichier_introuvable" : (e as { tropLourd?: boolean })?.tropLourd ? "document_trop_lourd" : "pdf_illisible" };
        echecs += 1;
      }
      const { error: errNote } = await admin.rpc("rag_document_noter_estimation", { p_document_id: d.id, p_estimation: estimation });
      if (errNote) throw errNote;
      if (Date.now() - debut >= BUDGET_MS) break;
    }
  }
  return { mesures, echecs, ...(await actionEtat(admin)) };
}

async function actionEtat(admin: SupabaseClient) {
  const { data, error } = await admin.rpc("rag_file_etat");
  if (error) throw error;
  const etat = (data ?? {}) as { par_statut?: Record<string, number>; estimations?: Array<Record<string, number> | null>; cout_reel_usd?: number; dernier_passage?: unknown };
  const estimations = (etat.estimations ?? []).map((e) => (e && typeof e === "object" && !("erreur" in e) ? e : null));
  return {
    file: etat.par_statut ?? {}, cout_reel_usd: etat.cout_reel_usd ?? 0, dernier_passage: etat.dernier_passage ?? null,
    estimation: resumeEstimations(estimations),
    en_erreur_de_mesure: (etat.estimations ?? []).filter((e) => e && typeof e === "object" && "erreur" in e).length,
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { body = {}; }
  const action = typeof body.action === "string" ? body.action : "traiter";

  const refus = action === "traiter" ? secretValide(req, ["MDH_CRON_SECRET"]) : secretValide(req, ["MDH_CRON_SECRET", "MDH_IMPORT_SECRET"]);
  if (refus) return refus;

  try {
    const admin = getAdminClient();
    if (action === "traiter") return jsonResponse(await actionTraiter(admin), 200);
    if (action === "mesurer") return jsonResponse(await actionMesurer(admin), 200);
    if (action === "etat") return jsonResponse(await actionEtat(admin), 200);
    if (action === "identifier_relancer") return jsonResponse(await actionIdentifierRelancer(admin, body.limite), 200);
    if (action === "enrichir_relancer") return jsonResponse(await actionEnrichirRelancer(admin, body.limite, body.marque), 200);
    if (action === "vectoriser_question") {
      const question = typeof body.question === "string" ? body.question.trim().slice(0, 500) : "";
      if (!question) return jsonResponse({ error: "question requise" }, 400);
      const termes = extraireTermes(question);
      const calcul = await vectoriser([question], MODELE_VECTEURS_ACTIF);
      return jsonResponse({ vecteur: calcul.vecteurs[0], termes, requete_mots: requeteMots(termes), modele: MODELE_VECTEURS_ACTIF.cle }, 200);
    }
    return jsonResponse({ error: "action inconnue" }, 400);
  } catch (e) {
    console.error(`[documents-ingestion] ${action} : ${sanitizeError(e, "erreur inattendue")}`);
    return jsonResponse({ error: sanitizeError(e, "erreur inattendue") }, 500);
  }
});
