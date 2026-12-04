// src/lib/assistant/liens.js — liens d'une ligne de résultat vers sa fiche. Module PUR (front).
// Cadrage § 5.6 : une colonne dont le nom est reconnu devient un lien sur la ligne, et la colonne d'identifiant n'est
// pas affichée. Le lien n'est qu'une navigation : c'est la page d'arrivée qui applique ses propres droits.

/** Colonne reconnue → adresse de la fiche. L'ordre décide quand une ligne porte plusieurs identifiants. */
export const COLONNES_LIENS = Object.freeze({
  client_id: (id) => `/clients/${id}`,
  lead_id: (id) => `/pipeline?tab=kanban&lead=${id}`,
  quote_id: (id) => `/devis?devis=${id}`,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @param {Record<string, unknown>|null|undefined} ligne une ligne du résultat
 * @returns {string|null} l'adresse de la fiche que la ligne désigne, ou null
 */
export function lienDeLigne(ligne) {
  if (!ligne || typeof ligne !== 'object') return null;
  for (const [colonne, adresse] of Object.entries(COLONNES_LIENS)) {
    const id = ligne[colonne];
    if (typeof id === 'string' && UUID.test(id)) return adresse(id);
  }
  return null;
}

/**
 * @param {string[]|null|undefined} colonnes colonnes du résultat, dans leur ordre
 * @returns {string[]} les mêmes, sans les colonnes de lien
 */
export function colonnesAffichees(colonnes) {
  return (colonnes || []).filter((c) => !Object.hasOwn(COLONNES_LIENS, c));
}
