// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/poidsCouche.js — ne pas éditer.
// src/lib/documents/poidsCouche.js — poids de la couche commune dans la recherche (module PUR, copié pour Deno).
// Repris d'Arpet : Frontend-Baikal supabase/functions/baikal-retrieval/search/layer-weight.ts (Sprint 1, S4.4).
// Chez Arpet : dans un projet, les documents de la couche application ne doivent pas prendre la place des pièces du
// projet, sauf quand la question porte sur une norme. Ici le « projet » est le client (le dossier) : quand la
// recherche porte sur un client, ses documents passent devant ceux de la couche commune, sauf si la question vise
// un document commun par nature (norme, notice, fiche technique).

const POIDS_DEFAUT = 0.5;
const MOTIF_COMMUN = /\b(dtu|nf\s?[a-z]?\s?\d|norme|normes|eurocode|réglementation|reglementation|notice|notices|manuel|fiche technique|fiches techniques|procédure|procedure)\b/i;

/**
 * @param {{ clientId?: string|null, termesNormatifs?: string[], question?: string, poidsRegle?: number }} p
 * @returns {number} entre 0,1 et 1
 */
export function poidsCoucheCommune(p) {
  if (!p?.clientId) return 1;
  if (Array.isArray(p.termesNormatifs) && p.termesNormatifs.length > 0) return 1;
  if (MOTIF_COMMUN.test(String(p.question ?? ''))) return 1;
  const w = Number.isFinite(p.poidsRegle) ? p.poidsRegle : POIDS_DEFAUT;
  return Math.min(1, Math.max(0.1, w));
}
