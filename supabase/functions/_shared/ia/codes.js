// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/ia/codes.js — ne pas éditer.
// src/lib/ia/codes.js — codes d'erreur du socle IA et leurs messages (module PUR, copié pour Deno par sync:tournee-engine).
// Aucun import. Même ton que messageErreurAssistant (src/lib/assistantPieces.js).

/** Codes d'erreur que les edges IA renvoient. */
export const IA_CODES = Object.freeze([
  'module_ferme', 'droit_requis', 'equipement_introuvable', 'sans_modele', 'sans_document', 'document_illisible',
  'preparation_en_cours', 'demande_vide', 'demande_trop_longue', 'donnee_client', 'credits_epuises',
  'ia_indisponible', 'reponse_illisible', 'action_inconnue', 'intervention_introuvable',
  'preparation_limite',
]);

const MESSAGES = {
  module_ferme: "L'assistant n'est pas activé pour votre organisation.",
  droit_requis: "Vous n'avez pas le droit d'utiliser l'assistant.",
  equipement_introuvable: "Cet équipement n'a pas été retrouvé dans votre organisation.",
  sans_modele: "Aucun modèle fabricant n'est rattaché à cet équipement : choisissez-le d'abord.",
  sans_document: "Aucune notice n'est disponible pour ce modèle.",
  document_illisible: 'La notice de ce modèle ne peut pas être lue.',
  preparation_en_cours: 'La notice est en cours de préparation. Réessayez dans quelques minutes.',
  demande_vide: 'Posez votre question avant de lancer la recherche.',
  demande_trop_longue: 'La question est trop longue : résumez-la en quelques mots.',
  donnee_client: 'La question contient une donnée du client (nom, téléphone ou e-mail). Reformulez sans elle.',
  credits_epuises: 'Les crédits IA du mois sont épuisés. Ils reviennent le mois prochain.',
  ia_indisponible: "L'assistant ne répond pas pour le moment. Réessayez dans quelques minutes.",
  reponse_illisible: "La réponse de l'assistant n'a pas pu être lue. Relancez la question.",
  action_inconnue: "Action non reconnue par l'assistant.",
  intervention_introuvable: "Cette intervention n'a pas été retrouvée dans votre organisation.",
  preparation_limite: 'La préparation prend plus de temps que prévu. Relancez pour continuer.',
};
const MESSAGE_GENERIQUE = "L'assistant a rencontré une erreur. Réessayez dans quelques minutes.";

/**
 * Message français d'un code d'erreur IA ; un code inconnu donne une phrase générique (jamais le code brut).
 * @param {unknown} code
 * @returns {string}
 */
export function messageIa(code) {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(MESSAGES, code)
    ? MESSAGES[/** @type {keyof typeof MESSAGES} */ (code)]
    : MESSAGE_GENERIQUE;
}
