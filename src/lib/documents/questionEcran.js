// src/lib/documents/questionEcran.js — règles de l'écran « Demander à la documentation » (module PUR, non copié
// pour Deno). Les composants de `components/documents/` ne calculent rien : ils lisent ces fonctions.
import { GENRES, QUESTION_MAX } from './reponseRecherche.js';
import { CODES_QUESTION } from './reponseQuestion.js';

/**
 * Verrou d'envoi : l'état « en cours » d'un composant n'arrive qu'au rendu suivant, un double clic ou une seconde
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

/** Choix au-dessus d'une question générale ; « tout » n'est pas envoyé (recherche dans tous les documents). */
export const CHOIX_GENRE = Object.freeze([
  { value: 'tout', label: 'Tout' },
  { value: 'regles', label: 'Règles et guides' },
  { value: 'notices', label: 'Notices' },
]);

/**
 * Genre à envoyer : seulement pour une question générale (ni client, ni modèle), et jamais « tout ».
 * @param {{ choix?: string, clientId?: string|null, equipmentModelId?: string|null }} p
 * @returns {string|null}
 */
export function genreAEnvoyer({ choix, clientId, equipmentModelId }) {
  if (clientId || equipmentModelId) return null;
  return GENRES.includes(choix) ? choix : null;
}

/**
 * La barre s'affiche-t-elle, et peut-on envoyer ?
 * @param {{ moduleOuvert: boolean, droit: boolean, enCours: boolean, question: string|null|undefined }} p
 * @returns {{ visible: boolean, peutEnvoyer: boolean }}
 */
export function etatBarre({ moduleOuvert, droit, enCours, question }) {
  const visible = moduleOuvert === true && droit === true;
  const longueur = typeof question === 'string' ? question.trim().length : 0;
  return { visible, peutEnvoyer: visible && !enCours && longueur >= 1 && longueur <= QUESTION_MAX };
}

const nombre = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/**
 * Documents des appareils du client encore en préparation (connus de la base interrogeable, pas encore prêts).
 * @param {Array<{ documents?: number, prets?: number }>|null|undefined} appareils
 * @returns {number}
 */
export function documentsEnPreparation(appareils) {
  if (!Array.isArray(appareils)) return 0;
  return appareils.reduce((n, a) => n + Math.max(0, nombre(a?.documents) - nombre(a?.prets)), 0);
}

/**
 * Phrase écrite sous la barre de la fiche client : ce sur quoi la réponse pourra s'appuyer.
 * `undefined` = état inconnu (chargement, échec) : rien n'est écrit, jamais « aucune documentation » supposé.
 * Un appareil est « documenté » quand un de ses documents au moins est prêt.
 * @param {Array<{ documents?: number, prets?: number }>|null|undefined} appareils
 * @returns {string}
 */
export function phraseCouverture(appareils) {
  if (!Array.isArray(appareils)) return '';
  if (!appareils.length) return 'Ce client n’a aucun appareil enregistré : la réponse ne s’appuiera que sur sa fiche.';
  const documentes = appareils.filter((a) => nombre(a?.prets) >= 1).length;
  const enPreparation = documentsEnPreparation(appareils);
  if (!documentes && !enPreparation) {
    return 'Aucune documentation pour les appareils de ce client : la réponse ne s’appuiera que sur sa fiche.';
  }
  const debut = `Documentation : ${pluriel(documentes, 'appareil')} sur ${appareils.length}.`;
  return enPreparation ? `${debut} ${pluriel(enPreparation, 'document')} en préparation.` : debut;
}

/**
 * Libellé d'une source : « Notice · INVICTA Lodi 10 · p. 12 ».
 * @param {{ titre?: string, appareils?: string[], pages?: string }|null|undefined} source
 * @returns {string}
 */
export function libelleSource(source) {
  const appareils = Array.isArray(source?.appareils) ? source.appareils.filter(Boolean).join(', ') : '';
  return [String(source?.titre || '').trim() || 'Document', appareils, String(source?.pages || '').trim()].filter(Boolean).join(' · ');
}

/**
 * D'où vient une réponse, dans l'ordre d'affichage.
 * @param {{ rien_trouve?: boolean, sources?: unknown[], d_apres_la_fiche?: boolean, sans_source?: boolean }|null|undefined} reponse
 * @returns {Array<'documentation'|'fiche'|'sans_source'|'rien'>}
 */
export function provenances(reponse) {
  if (!reponse || reponse.rien_trouve) return ['rien'];
  const liste = [];
  if (Array.isArray(reponse.sources) && reponse.sources.length) liste.push('documentation');
  if (reponse.d_apres_la_fiche) liste.push('fiche');
  if (!liste.length) liste.push('sans_source');
  return liste;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Modèle sur lequel borner une question, depuis une ligne du tableau croisé de la Bibliothèque : seulement une
 * ligne de modèle qui a une fiche de modèle (sa clé est l'identifiant de la fiche). Un modèle saisi à la main sans
 * fiche, « Toute la marque » et « Autres modèles » n'ont pas de borne possible.
 * @param {{ marque?: string }|null|undefined} marque
 * @param {{ cle?: string, nom?: string, genre?: string }|null|undefined} ligne
 * @returns {{ id: string, libelle: string }|null}
 */
export function modelePourQuestion(marque, ligne) {
  if (ligne?.genre !== 'modele' || typeof ligne.cle !== 'string' || !UUID.test(ligne.cle)) return null;
  return { id: ligne.cle, libelle: [String(marque?.marque || '').trim(), String(ligne.nom || '').trim()].filter(Boolean).join(' ') };
}

/**
 * Phrase d'une erreur du service : celle du code de l'edge, sinon une phrase générique (jamais un message technique).
 * @param {{ code?: string }|null|undefined} erreur
 * @returns {string}
 */
export function messageErreurQuestion(erreur) {
  const code = erreur?.code;
  if (code === 'service_injoignable') return 'Le service est injoignable pour le moment. Réessayez.';
  if (typeof code === 'string' && Object.hasOwn(CODES_QUESTION, code)) return CODES_QUESTION[code];
  return 'La demande n’a pas abouti. Réessayez.';
}
