// supabase/functions/documents-ingestion/enrichissement.js — étape « enrichir » de l'ingestion
// Spec : docs/superpowers/specs/2026-12-05-enrichissement-passages-maillage-design.md § 5.4 et § 5.5.
// Pour chaque document commun identifié à enrichir (rag_enrichissement_prendre) : candidats du document
// (ref_candidats_document), passages à relire, puis lot par lot (5 passages au plus) : indices du texte, lecture par le
// modèle, accord par passage, puis écriture dans cet ordre : cibles de passage (rag_passage_cibles_ecrire, CHAQUE
// passage du lot cité, avec ou sans cible), lot (rag_enrichissement_ecrire_lot : concepts, références, questions,
// marquage, propositions), vecteurs des questions (rag_question_vecteurs_ecrire). Toutes les règles sont dans
// _shared/documents/enrichissement.js ; les accès (base, modèle, vecteurs, journal) sont INJECTÉS, ce fichier se teste
// donc par node (scripts/documents/enrichissement-etape.test.mjs).
//
// Issues d'un document :
//   - tous ses passages relus → terminer('faite') ;
//   - budget de temps ou plafond de coût du passage atteint → rendre(false) : la base rend l'essai et libère le bail si
//     un lot a été écrit sous ce jeton, sinon rien ne change (garde de progrès) ; la reprise relit les passages non marqués ;
//   - réponse illisible ou panne (modèle, base) → rendre(true) : l'essai reste compté, le bail court ; au moment de
//     l'échec, `essais` rendu par la prise ≥ 3 → terminer('echec', raison) (repris après 24 h) ;
//   - écriture refusée parce que le document a changé de main (jeton_invalide, bail_expire, generation_changee) : le
//     document est lâché sans rien appeler, la base le reprendra ;
//   - écriture refusée pour une donnée (passage_etranger, concept_inconnu, cible_inconnue, ligne_invalide…) :
//     terminer('echec', 'ecriture_refusee_<code>') tout de suite — rejouer le même lot redonnerait le même refus ;
//   - panne du service de vecteurs, ou plus le temps de vectoriser (délai = min(60 s, 145 s − temps écoulé depuis le
//     début de l'edge), rien sous 3 s) : le lot reste écrit, ses questions sont comptées sans vecteur ;
//   - passage absent de la réponse (le modèle en a rendu d'autres du lot) : seuls les passages rendus sont écrits (et
//     marqués) ; le document n'est pas fini : rendre(false) à la fin, la reprise relira les manquants. Aucun passage
//     reconnu, ou réponse coupée (stopReason « max_tokens ») = réponse illisible ;
//   - MDH_EDITEUR_ORG_ID absent : l'étape ne prend rien (on ne sait pas avant la prise si un document vient de
//     l'éditeur), le bilan le dit (`sans_org_editeur`) ;
//   - appel au coût inconnu (délai atteint, usage absent) : son coût MAXIMAL (jetons de sortie maximaux + entrée
//     estimée, tarif de ENRICHISSEMENT.modele) compte dans le plafond du passage ; le journal porte un coût NULL.
//
// LIMITE CONNUE : une panne du service de vecteurs laisse DÉFINITIVEMENT sans vecteur les questions des documents
// enrichis pendant la panne (rien ne les rattrape seul) ; seule l'action enrichir_relancer les rattrape, en repayant
// le modèle. Ces questions restent lisibles, mais ne sont pas cherchées par la branche vecteurs de rag_rechercher.
// Rien d'un client ne part au modèle : la liste des candidats et le texte des passages de la couche commune.

import {
  ENRICHISSEMENT, OUTIL_ENRICHISSEMENT, SYSTEME_ENRICHISSEMENT, accordPassage, blocsEnrichissement, indicesDuPassage,
  lireReponseEnrichissement, lotsDePassages,
} from "../_shared/documents/enrichissement.js";
import { coutUsd } from "../_shared/ia/credits.js";

/** Documents pris au plus par passage de l'edge (le budget de temps borne avant). */
export const DOCUMENTS_ENRICHIS_PAR_PASSAGE = 20;
/** Noms inconnus envoyés au plus par lot (borne de rag_enrichissement_ecrire_lot, qui refuserait tout le lot). */
const NOMS_PAR_LOT_MAX = 200;
/** Aucun document n'est pris à moins de cette marge de la fin du budget de départ (la prise compte un essai). */
const MARGE_PRISE_MS = 5_000;
/** Aucun appel de vecteurs ne doit finir après cet instant (depuis le début de l'edge ; l'edge est coupée à 150 s). */
const FIN_VECTEURS_MS = 145_000;
/** Délai maximal d'un appel de vecteurs, et délai en dessous duquel on ne le lance pas. */
const DELAI_VECTEURS_MAX_MS = 60_000;
const DELAI_VECTEURS_MIN_MS = 3_000;

/**
 * Coût maximal d'un appel dont l'usage est inconnu : jetons de sortie maximaux et entrée estimée (consigne, outil et
 * blocs, à 3 caractères par jeton, sans cache), au tarif de ENRICHISSEMENT.modele.
 * @param {Array<{ text?: string }>} blocs
 * @returns {number}
 */
export function coutMaximalAppel(blocs) {
  const caracteres = SYSTEME_ENRICHISSEMENT.length + JSON.stringify(OUTIL_ENRICHISSEMENT).length
    + (Array.isArray(blocs) ? blocs : []).reduce((n, b) => n + String(b?.text ?? "").length, 0);
  return coutUsd(ENRICHISSEMENT.modele, { input_tokens: Math.ceil(caracteres / 3), output_tokens: ENRICHISSEMENT.max_tokens }) ?? 0;
}
/** Refus qui veulent dire « le document n'est plus à nous » : on le lâche, la base le reprendra. */
const REFUS_DE_MAIN = new Set(["jeton_invalide", "bail_expire", "generation_changee", "bail_perdu"]);
/** Refus nommés d'une donnée (les écrivains de 20261209_3, 20261210_1 et 20261210_2). */
const REFUS_DE_DONNEE = [
  "passage_etranger", "concept_inconnu", "cible_inconnue", "ligne_invalide", "parametres_invalides", "document_introuvable",
];

/**
 * Nature d'une erreur levée par une dépendance (erreur PostgREST `{ code, message }` ou exception).
 * @param {unknown} e
 * @returns {{ nature: 'bail_perdu' | 'donnee_refusee' | 'panne', code: string }}
 */
export function natureErreur(e) {
  const o = e && typeof e === "object" ? /** @type {{ code?: unknown, message?: unknown }} */ (e) : {};
  const message = typeof o.message === "string" ? o.message : "";
  const code = typeof o.code === "string" ? o.code : "";
  const nomme = [...REFUS_DE_MAIN].find((r) => message.includes(r));
  if (nomme || code === "55000") return { nature: "bail_perdu", code: nomme ?? "bail_perdu" };
  const refus = REFUS_DE_DONNEE.find((r) => message.includes(r));
  if (refus) return { nature: "donnee_refusee", code: refus };
  if (code === "22023" || code === "P0002") return { nature: "donnee_refusee", code: code === "P0002" ? "document_introuvable" : "donnee_invalide" };
  return { nature: "panne", code: "panne" };
}

/**
 * @typedef {{ id: string, jeton: string, generation: number, empreinte?: string, marque: string|null, essais: number,
 *   apporte_par_org: string|null }} DocumentAEnrichir
 * @typedef {{ id: string, ordre: number, contenu: string }} Passage
 * @typedef {{ ok: boolean, entree?: unknown, usage?: unknown, dureeMs?: number, stopReason?: string|null }} ResultatAppel
 * @typedef {{ lignes?: number, propositions?: number, alarmes_sans_carte?: number,
 *   questions?: Array<{ id: string, passage_id: string, ordre: number }> }} RetourLot
 * @typedef {Object} Dependances
 * @property {(limite: number) => Promise<DocumentAEnrichir[]>} prendre documents pris sous bail (appelée pour UN document)
 * @property {(documentId: string) => Promise<any>} candidats sortie de ref_candidats_document
 * @property {(documentId: string, jeton: string) => Promise<Passage[]>} passages passages à relire
 * @property {(blocs: Array<Record<string, unknown>>) => Promise<ResultatAppel>} appeler appel au modèle (outil forcé)
 * @property {(resultat: ResultatAppel) => number|null} cout coût en dollars d'un appel (null = inconnu)
 * @property {(textes: string[], org: string, delaiMs: number) => Promise<{ vecteurs: number[][], coutUsd: number|null }>} vectoriser vecteurs du modèle actif (délai de l'appel)
 * @property {(id: string, jeton: string, generation: number, lignes: Array<Record<string, unknown>>) => Promise<unknown>} ecrireCibles rag_passage_cibles_ecrire
 * @property {(id: string, jeton: string, generation: number, lignes: Array<Record<string, unknown>>, noms: Array<Record<string, unknown>>) => Promise<RetourLot>} ecrireLot rag_enrichissement_ecrire_lot
 * @property {(id: string, jeton: string, lignes: Array<{ question_id: string, embedding: number[] }>) => Promise<unknown>} ecrireVecteursQuestions rag_question_vecteurs_ecrire
 * @property {(id: string, jeton: string, issue: 'faite'|'echec', raison: string|null, version: number) => Promise<unknown>} terminer
 * @property {(id: string, jeton: string, compte: boolean) => Promise<unknown>} rendre
 * @property {(org: string, resultat: ResultatAppel) => Promise<void>} journaliser journal de l'appel (0 crédit)
 * @property {(doc: DocumentAEnrichir) => string|null} orgDeJournal organisation du journal
 * @property {boolean} editeurConfigure MDH_EDITEUR_ORG_ID posé (sinon l'étape ne prend rien)
 * @property {() => number} [maintenant] horloge en millisecondes (Date.now par défaut)
 */

/**
 * @typedef {{ documents: number, faites: number, lots: number, passages: number, questions: number,
 *   questions_sans_vecteur: number, cout_usd: number, posees: Record<string, number>, a_valider: Record<string, number>,
 *   propositions: number, alarmes_sans_carte: number, noms_ecartes: number, passages_sans_reponse: number, echecs: number,
 *   rendus: number, bail_perdu: number, sans_organisation: number, sans_org_editeur: boolean, raisons: Array<{ id: string, issue: string, raison: string }> }} BilanEnrichissement
 */

/** @param {Record<string, number>} t @param {string} k */
const compter = (t, k) => { t[k] = (t[k] ?? 0) + 1; };

/**
 * Enrichit les documents à enrichir, un par un. Aucun document n'est pris (la prise compte un essai) ni aucun lot
 * commencé une fois `ENRICHISSEMENT.budget_depart_ms` écoulé depuis le début de l'edge, ou une fois le coût cumulé du
 * passage arrivé à `ENRICHISSEMENT.plafond_usd_par_passage`. Une erreur sur un document ne bloque pas le suivant.
 * @param {Dependances} deps
 * @param {{ debutEdge: number, maintenant?: () => number }} options
 * @returns {Promise<BilanEnrichissement>}
 */
export async function enrichirDocuments(deps, { debutEdge, maintenant: horloge } = /** @type {any} */ ({})) {
  const maintenant = typeof horloge === "function" ? horloge : typeof deps.maintenant === "function" ? deps.maintenant : () => Date.now();
  /** @type {BilanEnrichissement} */
  const bilan = {
    documents: 0, faites: 0, lots: 0, passages: 0, questions: 0, questions_sans_vecteur: 0, cout_usd: 0, posees: {}, a_valider: {},
    propositions: 0, alarmes_sans_carte: 0, noms_ecartes: 0, passages_sans_reponse: 0, echecs: 0, rendus: 0, bail_perdu: 0,
    sans_organisation: 0, sans_org_editeur: false, raisons: [],
  };
  if (deps.editeurConfigure !== true) {
    // Un document de l'éditeur (sans apporteur) ne se reconnaît qu'après la prise, qui compte un essai : sans le secret,
    // l'étape entière ne tourne pas.
    bilan.sans_org_editeur = true;
    return bilan;
  }
  const peutCommencer = () => maintenant() - debutEdge < ENRICHISSEMENT.budget_depart_ms && bilan.cout_usd < ENRICHISSEMENT.plafond_usd_par_passage;
  const ajouterCout = (/** @type {unknown} */ c) => { if (typeof c === "number" && Number.isFinite(c) && c > 0) bilan.cout_usd += c; };

  const peutPrendre = () => peutCommencer() && maintenant() - debutEdge < ENRICHISSEMENT.budget_depart_ms - MARGE_PRISE_MS;

  while (bilan.documents < DOCUMENTS_ENRICHIS_PAR_PASSAGE && peutPrendre()) {
    const pris = await deps.prendre(1);
    const doc = Array.isArray(pris) ? pris[0] : null;
    if (!doc) break;
    bilan.documents += 1;
    const noter = (/** @type {string} */ issue, /** @type {string} */ raison) => { bilan.raisons.push({ id: doc.id, issue, raison }); };

    /** Échec du lot (réponse illisible, panne) : essai compté ; au troisième, le document passe en échec. */
    const echouer = async (/** @type {string} */ raison) => {
      if (Number(doc.essais) >= 3) {
        try { await deps.terminer(doc.id, doc.jeton, "echec", raison, ENRICHISSEMENT.version); } catch { /* le bail expirera ; la prise balaie à 3 essais */ }
        bilan.echecs += 1;
        noter("echec", raison);
      } else {
        try { await deps.rendre(doc.id, doc.jeton, true); } catch { /* le bail expirera seul, l'essai reste compté */ }
        bilan.rendus += 1;
        noter("rendu", raison);
      }
    };
    /** Erreur d'une écriture ou d'une lecture de la base : selon sa nature. */
    const surErreur = async (/** @type {unknown} */ e) => {
      const n = natureErreur(e);
      if (n.nature === "bail_perdu") { bilan.bail_perdu += 1; noter("bail_perdu", n.code); return; }
      if (n.nature === "donnee_refusee") {
        const raison = `ecriture_refusee_${n.code}`;
        try { await deps.terminer(doc.id, doc.jeton, "echec", raison, ENRICHISSEMENT.version); } catch { /* le bail expirera */ }
        bilan.echecs += 1;
        noter("echec", raison);
        return;
      }
      await echouer("panne");
    };

    try {
      const org = deps.orgDeJournal(doc);
      if (!org) {
        // Impossible quand le secret est posé (garde d'entrée) : ni lecture ni appel, le bail expirera seul.
        bilan.sans_organisation += 1;
        noter("lache", "sans_organisation");
        continue;
      }

      const ref = await deps.candidats(doc.id);
      const aRelire = await deps.passages(doc.id, doc.jeton);
      const lots = lotsDePassages(Array.isArray(aRelire) ? aRelire : []);
      let fini = true;
      let manquants = 0;

      for (const lot of lots) {
        if (!peutCommencer()) {
          // Budget de temps ou de coût épuisé : la base rend l'essai si un lot a été écrit sous ce jeton.
          try { await deps.rendre(doc.id, doc.jeton, false); } catch { /* le bail expirera seul */ }
          bilan.rendus += 1;
          noter("rendu", "budget");
          fini = false;
          break;
        }

        const blocs = blocsEnrichissement(ref, lot);
        const reponse = await deps.appeler(blocs);
        const cout = deps.cout(reponse);
        // Coût inconnu (délai atteint, usage absent) : le maximal compte dans le plafond ; le journal porte NULL.
        ajouterCout(typeof cout === "number" && Number.isFinite(cout) ? cout : coutMaximalAppel(blocs));
        try { await deps.journaliser(org, reponse); } catch { /* le journal n'échoue jamais l'enrichissement */ }
        if (reponse?.ok !== true) { await echouer("ia_indisponible"); fini = false; break; }
        if (reponse.stopReason === "max_tokens") { await echouer("reponse_illisible"); fini = false; break; }
        const lecture = lireReponseEnrichissement(reponse.entree, { ref, ordres: lot.map((p) => p.ordre) });
        if (!lecture.ok || lecture.parPassage.size === 0) { await echouer("reponse_illisible"); fini = false; break; }
        // Seuls les passages rendus par le modèle sont écrits (et marqués) ; les autres seront relus à la reprise.
        const rendus = lot.filter((p) => lecture.parPassage.has(p.ordre));
        bilan.passages_sans_reponse += lot.length - rendus.length;
        manquants += lot.length - rendus.length;

        /** @type {Array<Record<string, unknown>>} */
        const cibles = [];
        /** @type {Array<{ passage_id: string, concepts: string[], references: string[], questions: string[] }>} */
        const lignesLot = [];
        /** @type {Array<Record<string, unknown>>} */
        const noms = [];
        const posees = /** @type {Record<string, number>} */ ({});
        const aValider = /** @type {Record<string, number>} */ ({});
        for (const p of rendus) {
          const lu = lecture.parPassage.get(p.ordre);
          const ind = indicesDuPassage(p.contenu, ref);
          const accordes = accordPassage({ indices: ind.indices, ambigus: ind.ambigus, lecture: lu?.cibles ?? [], ref });
          // Chaque passage est cité : une ligne { passage_id } seule = « traité, zéro cible » (efface les cibles périmées).
          if (!accordes.length) cibles.push({ passage_id: p.id });
          for (const l of accordes) {
            cibles.push({ passage_id: p.id, nature: l.nature, cible: l.cible, statut: l.statut, origine: l.origine, confiance: l.confiance, raison: l.raison });
            if (l.statut === "posee") compter(posees, l.nature);
            else compter(aValider, l.raison);
          }
          lignesLot.push({ passage_id: p.id, concepts: lu?.concepts ?? [], references: lu?.references ?? [], questions: lu?.questions ?? [] });
          for (const n of lu?.noms_inconnus ?? []) noms.push({ nature: n.nature, texte: n.texte, marque: doc.marque ?? null });
        }

        /** @type {RetourLot} */
        let retour;
        try {
          await deps.ecrireCibles(doc.id, doc.jeton, doc.generation, cibles);
          retour = (await deps.ecrireLot(doc.id, doc.jeton, doc.generation, lignesLot, noms.slice(0, NOMS_PAR_LOT_MAX))) ?? {};
          bilan.noms_ecartes += Math.max(0, noms.length - NOMS_PAR_LOT_MAX);
        } catch (e) {
          await surErreur(e);
          fini = false;
          break;
        }
        bilan.lots += 1;
        bilan.passages += rendus.length;
        for (const [k, n] of Object.entries(posees)) bilan.posees[k] = (bilan.posees[k] ?? 0) + n;
        for (const [k, n] of Object.entries(aValider)) bilan.a_valider[k] = (bilan.a_valider[k] ?? 0) + n;
        bilan.propositions += Number(retour.propositions ?? 0) || 0;
        bilan.alarmes_sans_carte += Number(retour.alarmes_sans_carte ?? 0) || 0;

        // Vecteurs des questions : textes retrouvés par (passage, rang) dans ce que le lot a envoyé.
        const texteDe = new Map(lignesLot.map((l) => [l.passage_id, l.questions]));
        const questions = (Array.isArray(retour.questions) ? retour.questions : [])
          .map((q) => ({ id: q.id, texte: texteDe.get(q.passage_id)?.[Number(q.ordre) - 1] }))
          .filter((q) => typeof q.id === "string" && typeof q.texte === "string" && q.texte);
        bilan.questions += questions.length;
        if (!questions.length) continue;
        const delaiVecteurs = Math.min(DELAI_VECTEURS_MAX_MS, FIN_VECTEURS_MS - (maintenant() - debutEdge));
        if (delaiVecteurs < DELAI_VECTEURS_MIN_MS) {
          // Plus le temps de vectoriser avant la coupure de l'edge (150 s) : le lot reste écrit, ses questions sans vecteur.
          bilan.questions_sans_vecteur += questions.length;
          continue;
        }
        let vecteurs;
        try {
          const calcul = await deps.vectoriser(questions.map((q) => q.texte), org, delaiVecteurs);
          ajouterCout(calcul?.coutUsd);
          vecteurs = Array.isArray(calcul?.vecteurs) && calcul.vecteurs.length === questions.length ? calcul.vecteurs : null;
        } catch {
          vecteurs = null;
        }
        if (!vecteurs) { bilan.questions_sans_vecteur += questions.length; continue; }
        try {
          await deps.ecrireVecteursQuestions(doc.id, doc.jeton, questions.map((q, i) => ({ question_id: q.id, embedding: vecteurs[i] })));
        } catch (e) {
          if (natureErreur(e).nature === "bail_perdu") { bilan.bail_perdu += 1; noter("bail_perdu", natureErreur(e).code); fini = false; break; }
          // Lot déjà écrit et marqué : ses questions restent sans vecteur (cherchables par le passage), on continue.
          bilan.questions_sans_vecteur += questions.length;
        }
      }

      if (fini && manquants > 0) {
        // Des passages n'ont pas été rendus par le modèle : le document a avancé (lots écrits), la reprise les relira.
        try { await deps.rendre(doc.id, doc.jeton, false); } catch { /* le bail expirera seul */ }
        bilan.rendus += 1;
        noter("rendu", "passages_sans_reponse");
      } else if (fini) {
        try {
          await deps.terminer(doc.id, doc.jeton, "faite", null, ENRICHISSEMENT.version);
          bilan.faites += 1;
        } catch (e) {
          await surErreur(e);
        }
      }
    } catch (e) {
      // Lecture en panne (candidats, passages), modèle injoignable : rien n'est écrit pour ce lot.
      await surErreur(e);
    }
  }
  bilan.cout_usd = Math.round(bilan.cout_usd * 1e9) / 1e9;
  return bilan;
}
