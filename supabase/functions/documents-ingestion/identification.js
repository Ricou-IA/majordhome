// supabase/functions/documents-ingestion/identification.js — passe « identifier » de l'ingestion
// Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.4 et § 5.9.
// Pour chaque document commun dont le texte est prêt (rag_identification_prendre) : indices du chemin, alias de la
// référence de sa marque, une lecture par le modèle (début du texte + liste fermée des candidats), accord, écriture
// (rag_identification_ecrire). Toutes les règles sont dans _shared/documents/identification.js ; les accès (base,
// modèle, journal) sont INJECTÉS, ce fichier se teste donc par node (scripts/documents/identification-etape.test.mjs).
//
// Issues d'un document :
//   - écrit : cibles (seulement des candidats de la référence : la base refuse toute autre clé, et un seul refus ferait
//     échouer tout le document), noms inconnus (propositions d'ajout), type pour un document « à identifier » ;
//   - sans organisation de journal (MDH_EDITEUR_ORG_ID absent pour un dépôt de l'éditeur) : ni lecture ni appel ni
//     écriture, l'essai est RENDU (rag_identification_rendre) et le bail court jusqu'à son terme : le document reste à
//     faire, sans boucle d'échec ni reprise dans le même passage ;
//   - panne (texte absent, modèle indisponible, réponse illisible, base) : rien n'est écrit ; l'essai reste compté par
//     la prise et le document sera repris à l'expiration de son bail (échec au troisième essai sans issue).
// Rien d'un client ne part au modèle : l'extrait du document et la liste des candidats, rien d'autre (ni chemin, ni
// titre, ni organisation).

import { accorder, blocsIdentification, extraitPourIdentification, indicesDuChemin, lireReponseIdentification, trouverCibles } from "../_shared/documents/identification.js";

/**
 * Réglages de la passe : documents par passage, budget de démarrage, modèle et longueur de la réponse.
 * `budget_ms` se compte depuis le DÉBUT DE L'EDGE (comme BUDGET_CLASSEMENT_MS) : un appel au modèle peut durer 120 s
 * (DELAI_IA_MS) et l'edge est coupée à 150 s ; commencé au-delà de 20 s, il risquerait d'être coupé, payé sans être
 * écrit, et le passage perdrait sa ligne de journal.
 */
export const IDENTIFICATION = Object.freeze({ par_passage: 10, budget_ms: 20_000, modele: "claude-haiku-5-5", max_tokens: 2000 });

/**
 * Lignes au plus par liste écrite (cibles, noms inconnus) : la borne de rag_identification_ecrire, qui REFUSE toute
 * l'écriture au-delà (le document perdrait toutes ses cibles). Seul plafond, posé ici juste avant l'écriture.
 */
export const MAX_LIGNES_ECRITURE = 200;

/**
 * Temps encore disponible pour COMMENCER une identification, compté depuis le début de l'edge.
 * @param {number} debutEdge horodatage (ms) du début de l'edge
 * @param {number} maintenant horodatage (ms) actuel
 * @returns {number} millisecondes, jamais négatif
 */
export function budgetIdentification(debutEdge, maintenant) {
  return Math.max(0, IDENTIFICATION.budget_ms - (maintenant - debutEdge));
}

/**
 * @typedef {{ id: string, empreinte: string, couche?: string, apporte_par_org: string|null, titre: string,
 *   document_type: string, marque: string|null, indice: { chemin?: string, marque?: string }|null, origine: string,
 *   jeton: string, rattachements?: string[] }} DocumentAIdentifier
 * @typedef {{ nature: string, cible: string, texte_cle: string }} Alias
 * @typedef {{ nature: string, cle: string, libelle: string, alias: string[], est_famille?: boolean }} Candidat
 * @typedef {{ ok: boolean, entree?: unknown, usage?: unknown, dureeMs?: number }} ResultatAppel
 * @typedef {{ type: string|null, cibles: Array<Record<string, unknown>>, noms_inconnus: Array<{ nature: string, texte: string, marque: string|null }> }} Resultat
 * @typedef {Object} Dependances
 * @property {(limite: number) => Promise<DocumentAIdentifier[]>} prendre documents pris sous bail (appelée pour UN document)
 * @property {(empreinte: string, org: string) => Promise<Array<{ page: number, texte: string }>|null>} lireTexte texte commun prêt, null s'il manque
 * @property {(marque: string|null) => Promise<Alias[]>} alias alias de la référence (sans marque : marques, électroniques, composants)
 * @property {(marque: string|null) => Promise<Candidat[]>} candidats candidats montrés au modèle (même périmètre que `alias`)
 * @property {(blocs: Array<{ type: 'text', text: string }>) => Promise<ResultatAppel>} appeler appel au modèle (outil forcé)
 * @property {(id: string, jeton: string, resultat: Resultat) => Promise<unknown>} ecrire écriture sous bail (lève sinon)
 * @property {(id: string, jeton: string) => Promise<unknown>} rendre rend l'essai d'un document non lu (bail gardé)
 * @property {(org: string, resultat: ResultatAppel) => Promise<void>} journaliser journal de l'appel (0 crédit)
 * @property {(doc: DocumentAIdentifier) => string|null} orgDeJournal organisation de lecture et de journal
 * @property {() => number} [maintenant] horloge en millisecondes (Date.now par défaut)
 */

/** @param {unknown} v @returns {string|null} */
const texteOuNull = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Marque d'un document qui n'en déclare pas : celle que lit le chemin quand il n'en lit qu'une, sinon celle dont la clé
 * préfixe TOUS les modèles rattachés (clé de modèle = clé de marque + « _ »). Jamais un choix entre deux.
 * @param {{ textes: string[], texteFichier: string }} ind
 * @param {Alias[]} alias alias sans marque (marques, électroniques, composants)
 * @param {Candidat[]} candidats candidats sans marque
 * @param {unknown} rattachements
 * @returns {string|null}
 */
function marqueDevinee(ind, alias, candidats, rattachements) {
  const duChemin = [...new Set(trouverCibles(ind.textes, alias.filter((a) => a.nature === "marque"), ind.texteFichier).map((c) => c.cible))];
  if (duChemin.length === 1) return duChemin[0];
  if (duChemin.length > 1) return null;
  const modeles = Array.isArray(rattachements) ? rattachements.filter((r) => typeof r === "string" && r) : [];
  if (!modeles.length) return null;
  const marques = candidats.filter((c) => c.nature === "marque").map((c) => c.cle);
  const parModele = modeles.map((m) => {
    const prefixes = marques.filter((k) => m.startsWith(`${k}_`)).sort((a, b) => b.length - a.length);
    return prefixes[0] ?? null;
  });
  const toutes = new Set(parModele);
  return toutes.size === 1 && parModele[0] ? parModele[0] : null;
}

/**
 * Identifie les documents communs à identifier, un par un, dix au plus par passage. Aucun document n'est pris (la
 * prise compte un essai) ni aucun appel au modèle commencé une fois `budgetMs` écoulé depuis l'appel (l'appelant passe
 * `budgetIdentification(debutEdge, Date.now())`). Un document pris dont l'appel n'a plus le temps de partir voit son
 * essai rendu. Une erreur sur un document ne bloque pas le suivant.
 * @param {Dependances} deps
 * @param {{ budgetMs?: number }} [options]
 * @returns {Promise<{ faits: number, a_valider: number, echecs: number, sans_organisation: number, cibles_ecartees: number }>}
 *   `faits` = documents écrits ; `a_valider` = documents écrits avec au moins une cible à valider ; `echecs` = documents
 *   pris sans écriture (panne) ; `sans_organisation` = documents non lus faute d'organisation de journal ;
 *   `cibles_ecartees` = cibles retenues par l'accord mais absentes des candidats, donc jamais envoyées
 */
export async function identifierDocuments(deps, { budgetMs = IDENTIFICATION.budget_ms } = {}) {
  const maintenant = typeof deps.maintenant === "function" ? deps.maintenant : () => Date.now();
  const debut = maintenant();
  const bilan = { faits: 0, a_valider: 0, echecs: 0, sans_organisation: 0, cibles_ecartees: 0 };
  let vus = 0;

  while (vus < IDENTIFICATION.par_passage && maintenant() - debut < budgetMs) {
    const pris = await deps.prendre(1);
    const doc = Array.isArray(pris) ? pris[0] : null;
    if (!doc) break;
    vus += 1;
    try {
      const org = deps.orgDeJournal(doc);
      if (!org) {
        bilan.sans_organisation += 1;
        try { await deps.rendre(doc.id, doc.jeton); } catch { /* le bail expirera seul ; l'essai reste compté */ }
        continue;
      }

      const pages = await deps.lireTexte(doc.empreinte, org);
      if (!Array.isArray(pages)) { bilan.echecs += 1; continue; }

      const ind = indicesDuChemin(doc.indice?.chemin ?? doc.titre);
      let marque = texteOuNull(doc.marque) ?? texteOuNull(doc.indice?.marque);
      let alias = await deps.alias(marque);
      let candidats = await deps.candidats(marque);
      if (!marque) {
        const devinee = marqueDevinee(ind, alias ?? [], candidats ?? [], doc.rattachements);
        if (devinee) {
          marque = devinee;
          alias = await deps.alias(marque);
          candidats = await deps.candidats(marque);
        }
      }
      alias = Array.isArray(alias) ? alias : [];
      candidats = Array.isArray(candidats) ? candidats : [];

      const indices = trouverCibles(ind.textes, alias, ind.texteFichier);

      /** @type {{ type: string|null, cibles: any[], noms_inconnus: Array<{ nature: string, texte: string }> }} */
      let lecture = { type: null, cibles: [], noms_inconnus: [] };
      const extrait = extraitPourIdentification(pages);
      if (extrait) {
        if (maintenant() - debut >= budgetMs) {
          // Plus le temps de lancer un appel : l'essai est rendu, le document attend la fin de son bail.
          try { await deps.rendre(doc.id, doc.jeton); } catch { /* l'essai reste compté */ }
          break;
        }
        const reponse = await deps.appeler(blocsIdentification(extrait, candidats));
        try { await deps.journaliser(org, reponse); } catch { /* le journal n'échoue jamais l'identification */ }
        if (reponse?.ok !== true || !reponse.entree || typeof reponse.entree !== "object") { bilan.echecs += 1; continue; }
        lecture = lireReponseIdentification(reponse.entree, candidats);
        if (lecture.type === null) { bilan.echecs += 1; continue; }
      }

      const accordes = accorder({
        origine: /** @type {any} */ (doc.origine), rattachements: Array.isArray(doc.rattachements) ? doc.rattachements : [],
        indices, plage: ind.plage, lecture,
      });

      // Nature écrite = celle de la référence : un modèle famille (alias de nature « modele ») s'écrit « famille ».
      const natureDe = new Map(candidats.map((c) => [`${c.nature}|${c.cle}`, c.nature === "modele" && c.est_famille === true ? "famille" : c.nature]));
      const cibles = [];
      for (const c of accordes) {
        const nature = natureDe.get(`${c.nature}|${c.cible}`);
        if (!nature) { bilan.cibles_ecartees += 1; continue; }
        cibles.push({ ...c, nature });
      }

      const type = doc.document_type === "a_identifier" ? (ind.type ?? lecture.type ?? "autre") : null;
      const noms_inconnus = lecture.noms_inconnus.map((n) => ({ nature: n.nature, texte: n.texte, marque }));

      await deps.ecrire(doc.id, doc.jeton, {
        type, cibles: cibles.slice(0, MAX_LIGNES_ECRITURE), noms_inconnus: noms_inconnus.slice(0, MAX_LIGNES_ECRITURE),
      });
      bilan.faits += 1;
      if (cibles.some((c) => c.statut === "a_valider")) bilan.a_valider += 1;
    } catch {
      // Bail perdu ou base en panne : rien n'est écrit, l'essai reste compté ; document suivant.
      bilan.echecs += 1;
    }
  }
  return bilan;
}
