// src/lib/ia/fenetrePieces.js — règles de la fenêtre « Trouver la pièce ou la panne » (module PUR, front seulement).
// Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md § 6.3. Les composants de
// `components/assistant/` (TrouverPieceOuPanne, EtageNotice, ReponseNotice) ne calculent rien : tout est ici.
// Trois étages dans l'ordre : nomenclature et catalogues (sans crédit), notice (IA), web (IA, seulement après la
// notice ou quand elle est impossible — on ne cherche jamais dans le mauvais ordre).
import { moduleActif } from '../modules.js';
import { USAGES } from './credits.js';
import { messageIa } from './codes.js';
import { DEMANDE_MAX } from '../assistantPieces.js';
import { chercherDansNomenclature, cle } from '../catalogue/nomenclature.js';
import { MOTS_VIDES_SAV } from '../documents/motsCles.js';

/** États de la notice où la question est impossible : l'étage web s'ouvre d'office. */
const NOTICE_IMPOSSIBLE = new Set(['sans_modele', 'sans_document', 'document_illisible']);

/** Au plus ce nombre de lignes de nomenclature affichées à l'étage 1 (au-delà, on invite à préciser). */
export const NOMENCLATURE_MAX = 20;

/**
 * Quel bouton afficher sur l'appareil : la nouvelle fenêtre si `ia_service` est ouvert, sinon l'ancienne recherche
 * web si `assistant` l'est, sinon rien. Jamais sans le droit `assistant_pieces:use`.
 * @param {object|null|undefined} settings réglages de l'organisation
 * @param {boolean} droit `can('assistant_pieces', 'use')`
 * @returns {'notice'|'web'|null}
 */
export function boutonRecherche(settings, droit) {
  if (droit !== true || !settings) return null;
  if (moduleActif(settings, 'ia_service')) return 'notice';
  if (moduleActif(settings, 'assistant')) return 'web';
  return null;
}

/**
 * La recherche web (étage 3) est portée par l'edge `assistant-pieces`, qui exige le module `assistant`.
 * @param {object|null|undefined} settings
 * @returns {boolean}
 */
export function rechercheWebOuverte(settings) {
  return !!settings && moduleActif(settings, 'assistant');
}

/**
 * État de la notice lu dans la réponse `etat` de l'edge : 'chargement' | 'erreur' | 'pret' | raison de l'edge
 * (`sans_modele`, `sans_document`, `document_illisible`, `preparation_en_cours`, `credits_epuises`).
 * @param {{ peutDemander?: boolean, raison?: string|null }|null} etat
 * @param {{ isLoading?: boolean, error?: unknown }} lecture
 * @returns {string}
 */
export function etatDeLaNotice(etat, { isLoading, error } = {}) {
  if (error) return 'erreur';
  if (!etat || isLoading) return 'chargement';
  if (etat.peutDemander === true) return 'pret';
  return typeof etat.raison === 'string' && etat.raison ? etat.raison : 'erreur';
}

/**
 * Étages affichés. La notice disparaît quand elle est impossible (la fenêtre le dit) ; le web n'apparaît qu'une fois la
 * notice répondue, ou impossible, et seulement si le module `assistant` (qui porte la recherche web) est ouvert.
 * @param {{ etatNotice: string, aRepondu: boolean, webOuvert?: boolean }} p
 * @returns {{ notice: boolean, web: boolean }}
 */
export function etagesVisibles({ etatNotice, aRepondu, webOuvert = true }) {
  const impossible = NOTICE_IMPOSSIBLE.has(etatNotice);
  return { notice: !impossible, web: webOuvert === true && (impossible || aRepondu === true) };
}

/**
 * La recherche web peut-elle être proposée comme action ? Non si l'état dit les crédits épuisés, ou si le solde connu
 * ne couvre pas son estimation (l'edge la refuserait). Solde inconnu : proposée (l'edge tranche à la réservation).
 * @param {{ raison?: string|null, solde?: number }|null} etat
 * @returns {boolean}
 */
export function webPayable(etat) {
  if (etat?.raison === 'credits_epuises') return false;
  const solde = etat?.solde;
  if (typeof solde === 'number' && Number.isFinite(solde)) return solde >= USAGES.recherche_web.estimation;
  return true;
}

/**
 * Ce qu'Échap (ou le fond) ferme : d'abord un sous-calque ouvert (recherche web, choix du modèle), puis le lecteur de
 * notice intégré, puis la fenêtre.
 * @param {{ sousCalque?: string|null, lecture?: object|null }} p
 * @returns {'sous_calque'|'lecteur'|'fenetre'}
 */
export function etapeFermeture({ sousCalque, lecture } = {}) {
  if (sousCalque) return 'sous_calque';
  if (lecture) return 'lecteur';
  return 'fenetre';
}

/** Message d'une liste de pièces illisible (jamais « rien trouvé » : on monterait aux étages payants à tort). */
export const MESSAGE_NOMENCLATURE_INDISPONIBLE = 'Liste des pièces indisponible. Réessayez.';

/**
 * Affichage de l'étage 1 (nomenclature du modèle) : masqué sans modèle ou sans saisie ; chargement ; erreur de
 * lecture (jamais confondue avec « rien trouvé ») ; vide ; liste.
 * @param {{ modelId?: string|null, saisie?: string, chargement?: boolean, erreur?: unknown, total?: number }} p
 * @returns {'masque'|'chargement'|'erreur'|'vide'|'liste'}
 */
export function etatNomenclature({ modelId, saisie, chargement, erreur, total }) {
  if (!modelId || !String(saisie || '').trim()) return 'masque';
  if (erreur) return 'erreur';
  if (chargement) return 'chargement';
  return total > 0 ? 'liste' : 'vide';
}

/**
 * La notice a-t-elle déjà répondu sur cet appareil ? Une réponse affichée, ou une question gardée dans l'historique.
 * @param {{ reponseCourante?: object|null, questions?: object[] }} p
 * @returns {boolean}
 */
export function noticeARepondu({ reponseCourante, questions } = {}) {
  return !!reponseCourante || (Array.isArray(questions) && questions.length > 0);
}

/**
 * Geste principal de l'étage notice.
 * @param {string} etatNotice
 * @returns {'demander'|'preparer'|null}
 */
export function actionNotice(etatNotice, etat = null) {
  if (etatNotice === 'pret') return 'demander';
  // Préparation automatique (file du RAG) : l'écran attend, sans bouton. Sinon le bouton « Préparer la notice » reste.
  if (etatNotice === 'preparation_en_cours') return etat?.preparation === 'automatique' ? 'attendre' : 'preparer';
  return null;
}

/**
 * Texte d'attente pendant une préparation automatique : combien de documents sont prêts, et s'il y en a un d'illisible.
 * @param {{ documents?: Array<{ statut?: string }> }|null} etat
 * @returns {string}
 */
export function libelleAttente(etat) {
  const base = 'Documents en cours de préparation, prêts dans quelques minutes.';
  const documents = Array.isArray(etat?.documents) ? etat.documents : [];
  if (!documents.length) return base;
  const prets = documents.filter((d) => d?.statut === 'pret').length;
  if (prets > 0) return `${base} ${prets} document${prets > 1 ? 's' : ''} sur ${documents.length} ${prets > 1 ? 'sont prêts' : 'est prêt'}.`;
  if (documents.some((d) => d?.statut === 'echec')) return `${base} Un document n’a pas pu être lu.`;
  return base;
}

/**
 * Intervalle de relecture de l'état (ms), ou false : on ne relit tout seul que pendant une préparation automatique.
 * @param {{ raison?: string|null, preparation?: string }|null|undefined} etat
 * @returns {number|false}
 */
export function relectureAutomatique(etat) {
  return etat?.raison === 'preparation_en_cours' && etat?.preparation === 'automatique' ? 10000 : false;
}

/**
 * Prix estimé, en crédits (« ≈ 3 crédits »). Valeur inconnue : chaîne vide (jamais « ≈ 0 » inventé).
 * @param {unknown} credits
 * @returns {string}
 */
export function libellePrix(credits) {
  if (typeof credits !== 'number' || !Number.isFinite(credits) || credits < 0) return '';
  const n = Math.round(credits);
  return `≈ ${n} crédit${n > 1 ? 's' : ''}`;
}

/** Prix d'une question à la notice, tel que l'edge l'annonce (`etat.estimation`). @param {{ estimation?: number }|null} etat */
export function prixQuestion(etat) {
  return libellePrix(etat?.estimation);
}

/** Prix d'une recherche sur le web (registre des usages). */
export function prixWeb() {
  return libellePrix(USAGES.recherche_web.estimation);
}

/**
 * Crédits épuisés : palier simple ⇒ on propose la version IA ; palier IA ⇒ ils reviennent le mois prochain.
 * @param {'simple'|'ia'|string} palier
 * @returns {string}
 */
export function messageEpuise(palier) {
  return palier === 'ia'
    ? 'Les crédits IA du mois sont épuisés, jusqu’au mois prochain.'
    : 'Les crédits IA du mois sont épuisés ; ils reviennent le mois prochain. La version IA en offre beaucoup plus chaque mois.';
}

/**
 * Message d'une erreur de la notice (jamais le code brut).
 * @param {{ code?: string }|null|undefined} err
 * @param {string} palier
 * @returns {string}
 */
export function messageErreurNotice(err, palier) {
  const code = err?.code;
  if (code === 'credits_epuises') return messageEpuise(palier);
  return messageIa(code);
}

/**
 * Contrôle de la saisie avant l'envoi (le contrôle « donnée du client » est fait par l'edge, qui lit le client).
 * @param {string} demande
 * @returns {'demande_vide'|'demande_trop_longue'|null}
 */
export function refusDemande(demande) {
  const t = typeof demande === 'string' ? demande.trim() : '';
  if (!t) return 'demande_vide';
  if (t.length > DEMANDE_MAX) return 'demande_trop_longue';
  return null;
}

/**
 * Texte de la préparation en cours.
 * @param {{ document?: string, pagesFaites?: number|null, nbPages?: number|null }|null} progression
 * @returns {string}
 */
export function libelleProgression(progression) {
  const base = 'Préparation de la notice, une seule fois.';
  if (!progression?.document) return base;
  const { document, pagesFaites, nbPages } = progression;
  if (typeof pagesFaites === 'number' && typeof nbPages === 'number' && nbPages > 0) {
    return `${base} ${document} : ${pagesFaites} page${pagesFaites > 1 ? 's' : ''} sur ${nbPages}.`;
  }
  return `${base} ${document}.`;
}

/**
 * Étage 1 : lignes de la nomenclature retenues par la saisie (rien tant que la saisie est vide), plafonnées.
 * @param {object[]} parts
 * @param {string} saisie
 * @param {number} [max]
 * @returns {{ lignes: object[], total: number }}
 */
export function lignesNomenclature(parts, saisie, max = NOMENCLATURE_MAX) {
  if (!String(saisie || '').trim()) return { lignes: [], total: 0 };
  let trouvees = chercherDansNomenclature(parts || [], saisie);
  if (!trouvees.length) trouvees = chercherParMots(parts || [], saisie);
  return { lignes: trouvees.slice(0, max), total: trouvees.length };
}

/**
 * Mots qui ne désignent pas une pièce : articles, pronoms, mots de la question, état de la pièce, et l'appareil
 * lui-même (« poêle » retrouverait le « CENDRIER POELE »). Comparés sous leur forme `cle`. Seule définition :
 * `MOTS_VIDES_SAV` de `src/lib/documents/motsCles.js` (la recherche dans les documents s'en sert aussi).
 */
const MOTS_VIDES = new Set(MOTS_VIDES_SAV);

/**
 * Une phrase (« La vitre est fêlée, quelle pièce commander ? ») ne figure telle quelle dans aucune désignation :
 * chaque mot utile (3 caractères au moins, hors `MOTS_VIDES`) est cherché dans la référence et la désignation, et les
 * lignes qui en contiennent le plus passent devant (à égalité, l'ordre de la nomenclature). Recette R302, 2026-11-29.
 * @param {object[]} parts
 * @param {string} saisie
 * @returns {object[]}
 */
function chercherParMots(parts, saisie) {
  const mots = [...new Set(String(saisie || '').split(/[^\p{L}\p{N}]+/u).map(cle))]
    .filter((m) => m.length >= 3 && !MOTS_VIDES.has(m));
  if (!mots.length) return [];
  return parts
    .map((l, i) => {
      const texte = cle(`${l.piece_reference} ${l.piece_name}`);
      return { l, i, n: mots.filter((m) => texte.includes(m)).length };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.l);
}

/**
 * Désignation affichée d'une pièce de la réponse : celle de la nomenclature pour une pièce trouvée (la désignation
 * du modèle n'est pas fiable), sinon celle rendue par le modèle.
 * @param {{ statut?: string, designation?: string, ligne?: { piece_name?: string }|null }} piece
 * @returns {string}
 */
export function designationPiece(piece) {
  if (piece?.statut === 'trouvee' && piece.ligne?.piece_name) return piece.ligne.piece_name;
  return piece?.designation || '';
}

/**
 * La pièce est-elle déjà sur la carte SAV ? Même clé que l'enregistrement (appareil + référence + repère).
 * @param {object[]|undefined} selections lignes de sav_part_selections de la carte
 * @param {string} equipmentId
 * @param {{ piece_reference?: string, repere?: string|number|null }|null} ligne
 * @returns {boolean}
 */
export function estSurLaCarte(selections, equipmentId, ligne) {
  if (!Array.isArray(selections) || !ligne) return false;
  const repere = ligne.repere == null ? '' : String(ligne.repere);
  return selections.some((s) => s.equipment_id === equipmentId
    && s.piece_reference === ligne.piece_reference && (s.repere ?? '') === repere);
}

/**
 * Geste offert par une pièce (de la réponse ou de la nomenclature) :
 * - 'carte' : « Mettre sur la carte SAV » (carte SAV ouverte, liste connue et modifiable) ;
 * - 'deja'  : déjà sur la carte (texte, pas de bouton) ;
 * - 'demande' : « Mettre sur la demande SAV » (carte d'un appareil, pas de carte SAV, droit de ranger) ;
 * - null : aucun geste (pièce à vérifier, sans ligne de nomenclature, liste verrouillée, ou réponse gardée d'un
 *   AUTRE modèle que celui rattaché aujourd'hui à l'appareil : sa ligne n'est plus celle de la nomenclature actuelle).
 * `modeleDeLaReponse` : modèle pour lequel une réponse gardée a été rendue ; `undefined` = ligne de la nomenclature
 * actuelle (étage 1).
 * @param {{ piece: { statut?: string, ligne?: object|null }, interventionId?: string|null, modifiable?: boolean,
 *   selections?: object[], equipmentId?: string, peutRanger?: boolean, modeleActuel?: string|null,
 *   modeleDeLaReponse?: string|null }} p
 * @returns {'carte'|'deja'|'demande'|null}
 */
export function gestePiece({
  piece, interventionId, modifiable, selections, equipmentId, peutRanger, modeleActuel = null, modeleDeLaReponse,
}) {
  const autreModele = modeleDeLaReponse !== undefined && (modeleDeLaReponse ?? null) !== (modeleActuel ?? null);
  if (piece?.statut !== 'trouvee' || !piece.ligne || autreModele) return null;
  if (interventionId) {
    if (estSurLaCarte(selections, equipmentId, piece.ligne)) return 'deja';
    return modifiable === true ? 'carte' : null;
  }
  return peutRanger === true ? 'demande' : null;
}

/**
 * Document cité : la citation porte le RANG du document dans la consigne (à partir de 1) ; la réponse gardée range
 * ce rang avec l'id du document (vue majordhome_equipment_model_documents), qu'on retrouve dans les documents de
 * l'appareil. Rang ou document inconnu : null (la citation reste lisible, sans lien).
 * @param {{ document: number, page: number }} citation
 * @param {{ documents?: Array<{ rang: number, id: string, titre?: string }> }|null} reponse
 * @param {object[]|undefined} documents documents de l'appareil (avec `storage_path`)
 * @returns {object|null}
 */
export function documentCite(citation, reponse, documents) {
  const cite = (reponse?.documents || []).find((d) => d.rang === citation?.document);
  if (!cite?.id || !Array.isArray(documents)) return null;
  return documents.find((d) => d.id === cite.id) || null;
}

/**
 * Libellé d'une citation (« Notice, page 12 »).
 * @param {{ document: number, page: number }} citation
 * @param {{ documents?: Array<{ rang: number, titre?: string }> }|null} reponse
 * @returns {string}
 */
export function libelleCitation(citation, reponse) {
  const cite = (reponse?.documents || []).find((d) => d.rang === citation?.document);
  return `${cite?.titre || `Document ${citation?.document}`}, page ${citation?.page}`;
}

/**
 * Réponse gardée (forme de `reponseAGarder` de l'edge) lue sans planter sur un champ absent.
 * @param {object|null|undefined} r
 * @returns {{ texte: string, rienTrouve: boolean, citations: Array<{document:number,page:number}>,
 *   pieces: object[], etapes: string[], tronque: boolean }}
 */
export function lireReponse(r) {
  const tableau = (v) => (Array.isArray(v) ? v : []);
  return {
    texte: typeof r?.reponse === 'string' ? r.reponse : '',
    rienTrouve: r?.rien_trouve === true,
    citations: tableau(r?.citations),
    pieces: tableau(r?.pieces),
    etapes: tableau(r?.etapes).filter((e) => typeof e === 'string'),
    tronque: r?.tronque === true,
  };
}
