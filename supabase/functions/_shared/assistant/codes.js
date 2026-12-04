// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/assistant/codes.js — ne pas éditer.
// src/lib/assistant/codes.js — codes ↔ messages de l'assistant (bêta « explorer la base »). Module PUR, copié pour Deno.
// Cadrage : docs/superpowers/specs/2026-12-04-assistant-ia-design.md § 5.3. L'edge `assistant-base` ne rend que ces
// codes ; l'écran les traduit ici. Un code ajouté d'un côté s'ajoute de l'autre (scripts/assistant/edge.test.mjs).

/** Phrase affichée pour chaque code rendu par l'edge ou levé par la base. */
export const CODES_ASSISTANT = Object.freeze({
  question_requise: 'Écrivez une question.',
  question_trop_longue: 'La question dépasse 500 caractères.',
  non_autorise: 'Cette page est réservée à l’administrateur.',
  module_ferme: 'L’assistant n’est pas ouvert pour votre entreprise.',
  plusieurs_organisations: 'L’assistant n’est pas disponible pour un compte membre de plusieurs entreprises.',
  compte_non_admis: 'L’assistant n’est pas disponible pour ce compte.',
  // Le message des crédits épuisés dépend du palier : l'écran le prend de `messageEpuise` du socle IA.
  credits_epuises: 'Les crédits IA du mois sont épuisés.',
  ia_indisponible: 'L’assistant n’a pas répondu. Réessayez.',
  reponse_illisible: 'La réponse de l’assistant n’a pas pu être lue.',
  refus_modele: 'L’assistant a refusé de répondre à cette question. Reformulez-la.',
  requete_refusee: 'La requête proposée a été refusée.',
  requete_en_erreur: 'La base a refusé la requête.',
  delai_depasse: 'La requête a pris trop de temps. Précisez la question.',
  question_inconnue: 'Cette question n’existe plus.',
  service_injoignable: 'Service injoignable. Réessayez.',
});

const REPLI = 'L’assistant est indisponible pour le moment.';

/**
 * @param {unknown} code code rendu par l'edge
 * @returns {string} la phrase à afficher (repli pour un code inconnu)
 */
export function messageAssistant(code) {
  return typeof code === 'string' && Object.hasOwn(CODES_ASSISTANT, code) ? CODES_ASSISTANT[code] : REPLI;
}
