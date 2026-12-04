// src/lib/assistant/ecran.js — règles de la page « Assistant » (bêta « explorer la base »). Module PUR (front).
// La page et ses composants ne calculent rien : tout ce qui se décide est ici, testé (scripts/assistant/ecran.test.mjs).
import { moduleActif } from '../modules.js';
import { libellePrix } from '../ia/fenetrePieces.js';
import { ECHANGES_MAX, QUESTION_MAX } from './question.js';
import { CODES_ASSISTANT, messageAssistant } from './codes.js';

/**
 * La page s'ouvre à l'administrateur d'une entreprise dont le module `exploration_base` est ouvert.
 * @param {{ isOrgAdmin?: boolean, settings?: Record<string, unknown>|null }} qui
 * @returns {boolean}
 */
export function peutOuvrirAssistant({ isOrgAdmin, settings } = {}) {
  return isOrgAdmin === true && moduleActif(settings || {}, 'exploration_base') === true;
}

/** @param {Record<string, unknown>|null|undefined} settings @returns {boolean} les fonctions IA ne sont pas en service */
export function iaFermee(settings) {
  return moduleActif(settings || {}, 'ia_service') !== true;
}

/**
 * Compte affiché au-dessus du tableau.
 * @param {{ total?: number, plus?: boolean, affichees?: number }} r
 * @returns {string}
 */
export function libelleLignes({ total = 0, plus = false, affichees = 0 } = {}) {
  if (plus) return `${affichees} premières lignes sur plus de ${total}`;
  if (total > affichees) return `${affichees} premières lignes sur ${total}`;
  if (total <= 0) return 'Aucune ligne';
  return total === 1 ? '1 ligne' : `${total} lignes`;
}

/**
 * Identifiants des dernières questions de la page, rappelées au modèle (il relit le reste en base).
 * @param {Array<{ question_id?: string|null }>|null|undefined} reponses réponses de la page, la plus ancienne d'abord
 * @returns {string[]}
 */
export function precedentsDeLaPage(reponses) {
  const ids = (reponses || []).map((r) => r?.question_id).filter((id) => typeof id === 'string' && id);
  // Un rejeu remet sa question en dernier : la dernière occurrence fait foi.
  return ids.filter((id, i) => ids.lastIndexOf(id) === i).slice(-ECHANGES_MAX);
}

/** @param {unknown} estimation crédits estimés d'une question @returns {string} vide tant que le prix n'est pas mesuré */
export function libellePrixQuestion(estimation) {
  return typeof estimation === 'number' && estimation > 0 ? libellePrix(estimation) : '';
}

/** Onglets sous la zone de question (état dans l'URL, `?onglet=`). */
export const ONGLETS = Object.freeze([
  { id: 'historique', label: 'Historique' },
  { id: 'signalements', label: 'Signalements' },
]);

/** @param {string|null|undefined} valeur valeur de `?onglet=` @returns {'historique'|'signalements'} */
export function ongletActif(valeur) {
  return valeur === 'signalements' ? 'signalements' : 'historique';
}

/**
 * Une requête que la base a refusée est encore une réponse : on la montre avec sa question et sa requête, et elle se
 * signale si la question a été gardée (`question_id`). Toute autre erreur (crédits, service) n'est qu'un message.
 * @param {{ code?: string, data?: Record<string, unknown>|null }|null|undefined} err erreur d'une mutation
 * @returns {Record<string, unknown>|null}
 */
export function reponseDepuisErreur(err) {
  const data = err?.data;
  if (!data || typeof data !== 'object' || typeof data.question !== 'string') return null;
  return { ...data, code: err.code };
}

/**
 * Compteur de caractères de la question, montré à l'approche de la limite.
 * @param {string} texte
 * @returns {{ texte: string, depasse: boolean }|null}
 */
export function compteurQuestion(texte) {
  const n = String(texte || '').trim().length;
  if (n < QUESTION_MAX - 100) return null;
  return { texte: `${n} / ${QUESTION_MAX}`, depasse: n > QUESTION_MAX };
}

/** @param {string|null|undefined} date date de la carte (aaaa-mm-jj) @returns {string} mention sous le titre */
export function libelleCarte(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  return m ? `Bêta · carte de la base du ${m[3]}/${m[2]}` : 'Bêta';
}

/**
 * Ce qu'une réponse montre : le refus de la base (question gardée, requête, message), l'impossibilité dite par le
 * modèle, ou un résultat.
 * @param {{ code?: string, impossible?: boolean }|null|undefined} reponse
 * @returns {'erreur'|'impossible'|'resultat'}
 */
export function natureDeReponse(reponse) {
  if (reponse?.code) return 'erreur';
  return reponse?.impossible === true ? 'impossible' : 'resultat';
}

/**
 * Ce que l'historique dit d'une question gardée. Nombre de lignes inconnu : rien (jamais « Aucune ligne » supposé).
 * @param {{ impossible?: boolean, erreur?: string|null, nb_lignes?: number|null, plus?: boolean }|null|undefined} q
 * @returns {string}
 */
export function resumeDeQuestion(q) {
  if (!q) return '';
  if (q.impossible === true) return 'Sans réponse';
  if (q.erreur) return 'Requête en erreur';
  if (typeof q.nb_lignes !== 'number') return '';
  if (q.plus === true) return `Plus de ${q.nb_lignes} lignes`;
  if (q.nb_lignes <= 0) return 'Aucune ligne';
  return q.nb_lignes === 1 ? '1 ligne' : `${q.nb_lignes} lignes`;
}

/** @param {string|null|undefined} statut statut d'un signalement (`ouvert` | `traite`) @returns {string} */
export function libelleSignalement(statut) {
  return statut === 'traite' ? 'Traité' : 'À traiter';
}

/** Longueur gardée par la base pour le commentaire d'un signalement (public.assistant_signalement_creer). */
export const COMMENTAIRE_MAX = 1000;

/**
 * Verrou d'envoi : l'état « en cours » d'une mutation n'arrive qu'au rendu suivant, un double clic ou une double
 * touche Entrée partirait deux fois (deux questions payées). `prendre` rend faux tant que le verrou n'est pas rendu.
 * @returns {{ prendre: () => boolean, rendre: () => void }}
 */
export function creerVerrou() {
  let pris = false;
  return {
    prendre() { if (pris) return false; pris = true; return true; },
    rendre() { pris = false; },
  };
}

/**
 * Erreur gardée avec une question : soit un code de l'assistant (requête refusée, délai), soit le message de la base.
 * @param {string|null|undefined} erreur
 * @returns {string} la phrase du code, ou le message tel quel
 */
export function texteErreurBase(erreur) {
  if (typeof erreur !== 'string' || erreur === '') return '';
  return Object.hasOwn(CODES_ASSISTANT, erreur) ? messageAssistant(erreur) : erreur;
}
