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
//   - panne du service de vecteurs, ou plus le temps de vectoriser (au-delà de budget_depart_ms + delai_appel_ms
//     depuis le début de l'edge) : le lot reste écrit, ses questions sont comptées sans vecteur.
//   - passage absent de la réponse (le modèle en a rendu d'autres du lot) : indices seuls, compté
//     `passages_sans_reponse`, marqué traité comme les autres ; aucun passage reconnu = réponse illisible.
// Rien d'un client ne part au modèle : la liste des candidats et le texte des passages de la couche commune.

import {
  ENRICHISSEMENT, accordPassage, blocsEnrichissement, indicesDuPassage, lireReponseEnrichissement, lotsDePassages,
} from "../_shared/documents/enrichissement.js";

/** Documents pris au plus par passage de l'edge (le budget de temps borne avant). */
export const DOCUMENTS_ENRICHIS_PAR_PASSAGE = 20;
/** Noms inconnus envoyés au plus par lot (borne de rag_enrichissement_ecrire_lot, qui refuserait tout le lot). */
const NOMS_PAR_LOT_MAX = 200;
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
 * @typedef {{ ok: boolean, entree?: unknown, usage?: unknown, dureeMs?: number }} ResultatAppel
 * @typedef {{ lignes?: number, propositions?: number, alarmes_sans_carte?: number,
 *   questions?: Array<{ id: string, passage_id: string, ordre: number }> }} RetourLot
 * @typedef {Object} Dependances
 * @property {(limite: number) => Promise<DocumentAEnrichir[]>} prendre documents pris sous bail (appelée pour UN document)
 * @property {(documentId: string) => Promise<any>} candidats sortie de ref_candidats_document
 * @property {(documentId: string, jeton: string) => Promise<Passage[]>} passages passages à relire
 * @property {(blocs: Array<Record<string, unknown>>) => Promise<ResultatAppel>} appeler appel au modèle (outil forcé)
 * @property {(resultat: ResultatAppel) => number|null} cout coût en dollars d'un appel (null = inconnu)
 * @property {(textes: string[], org: string) => Promise<{ vecteurs: number[][], coutUsd: number|null }>} vectoriser vecteurs du modèle actif
 * @property {(id: string, jeton: string, generation: number, lignes: Array<Record<string, unknown>>) => Promise<unknown>} ecrireCibles rag_passage_cibles_ecrire
 * @property {(id: string, jeton: string, generation: number, lignes: Array<Record<string, unknown>>, noms: Array<Record<string, unknown>>) => Promise<RetourLot>} ecrireLot rag_enrichissement_ecrire_lot
 * @property {(id: string, jeton: string, lignes: Array<{ question_id: string, embedding: number[] }>) => Promise<unknown>} ecrireVecteursQuestions rag_question_vecteurs_ecrire
 * @property {(id: string, jeton: string, issue: 'faite'|'echec', raison: string|null, version: number) => Promise<unknown>} terminer
 * @property {(id: string, jeton: string, compte: boolean) => Promise<unknown>} rendre
 * @property {(org: string, resultat: ResultatAppel) => Promise<void>} journaliser journal de l'appel (0 crédit)
 * @property {(doc: DocumentAEnrichir) => string|null} orgDeJournal organisation du journal
 * @property {() => number} [maintenant] horloge en millisecondes (Date.now par défaut)
 */

/**
 * @typedef {{ documents: number, faites: number, lots: number, passages: number, questions: number,
 *   questions_sans_vecteur: number, cout_usd: number, posees: Record<string, number>, a_valider: Record<string, number>,
 *   propositions: number, alarmes_sans_carte: number, passages_sans_reponse: number, echecs: number, rendus: number,
 *   bail_perdu: number, sans_organisation: number, raisons: Array<{ id: string, issue: string, raison: string }> }} BilanEnrichissement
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
    propositions: 0, alarmes_sans_carte: 0, passages_sans_reponse: 0, echecs: 0, rendus: 0, bail_perdu: 0, sans_organisation: 0, raisons: [],
  };
  const peutCommencer = () => maintenant() - debutEdge < ENRICHISSEMENT.budget_depart_ms && bilan.cout_usd < ENRICHISSEMENT.plafond_usd_par_passage;
  const ajouterCout = (/** @type {unknown} */ c) => { if (typeof c === "number" && Number.isFinite(c) && c > 0) bilan.cout_usd += c; };

  while (bilan.documents < DOCUMENTS_ENRICHIS_PAR_PASSAGE && peutCommencer()) {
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
        // Sans organisation de journal (MDH_EDITEUR_ORG_ID absent) : ni lecture ni appel ; l'essai reste compté.
        bilan.sans_organisation += 1;
        try { await deps.rendre(doc.id, doc.jeton, true); } catch { /* le bail expirera seul */ }
        noter("rendu", "sans_organisation");
        continue;
      }

      const ref = await deps.candidats(doc.id);
      const aRelire = await deps.passages(doc.id, doc.jeton);
      const lots = lotsDePassages(Array.isArray(aRelire) ? aRelire : []);
      let fini = true;

      for (const lot of lots) {
        if (!peutCommencer()) {
          // Budget de temps ou de coût épuisé : la base rend l'essai si un lot a été écrit sous ce jeton.
          try { await deps.rendre(doc.id, doc.jeton, false); } catch { /* le bail expirera seul */ }
          bilan.rendus += 1;
          noter("rendu", "budget");
          fini = false;
          break;
        }

        const reponse = await deps.appeler(blocsEnrichissement(ref, lot));
        ajouterCout(deps.cout(reponse));
        try { await deps.journaliser(org, reponse); } catch { /* le journal n'échoue jamais l'enrichissement */ }
        if (reponse?.ok !== true) { await echouer("ia_indisponible"); fini = false; break; }
        const lecture = lireReponseEnrichissement(reponse.entree, { ref, ordres: lot.map((p) => p.ordre) });
        if (!lecture.ok || lecture.parPassage.size === 0) { await echouer("reponse_illisible"); fini = false; break; }

        /** @type {Array<Record<string, unknown>>} */
        const cibles = [];
        /** @type {Array<{ passage_id: string, concepts: string[], references: string[], questions: string[] }>} */
        const lignesLot = [];
        /** @type {Array<Record<string, unknown>>} */
        const noms = [];
        const posees = /** @type {Record<string, number>} */ ({});
        const aValider = /** @type {Record<string, number>} */ ({});
        for (const p of lot) {
          const lu = lecture.parPassage.get(p.ordre);
          if (!lu) bilan.passages_sans_reponse += 1;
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
        } catch (e) {
          await surErreur(e);
          fini = false;
          break;
        }
        bilan.lots += 1;
        bilan.passages += lot.length;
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
        if (maintenant() - debutEdge >= ENRICHISSEMENT.budget_depart_ms + ENRICHISSEMENT.delai_appel_ms) {
          // Plus le temps de vectoriser avant la coupure de l'edge (150 s) : le lot reste écrit, ses questions sans vecteur.
          bilan.questions_sans_vecteur += questions.length;
          continue;
        }
        let vecteurs;
        try {
          const calcul = await deps.vectoriser(questions.map((q) => q.texte), org);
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

      if (fini) {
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
