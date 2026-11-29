// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/vecteursLots.js — ne pas éditer.
// src/lib/documents/vecteursLots.js — lots, lecture et coût d'un appel de vecteurs (module PUR, copié pour Deno).
// L'appel réseau est dans supabase/functions/_shared/documents/vecteurs.ts ; tout ce qui se teste sans réseau est ici.

/** Prix par million de jetons d'entrée, en dollars, par clé de modèle (`fournisseur/nom`). */
export const TARIFS_VECTEURS = Object.freeze({
  'openai/text-embedding-3-small': 0.02,
  'openai/text-embedding-3-large': 0.13,
});

/**
 * Découpe des textes en lots pour un appel groupé : `maxTextes` au plus et `maxCaracteres` au plus par lot, ordre
 * conservé. Un texte plus long que `maxCaracteres` part seul dans son lot.
 * @param {string[]|null|undefined} textes
 * @param {number} [maxTextes]
 * @param {number} [maxCaracteres]
 * @returns {string[][]}
 */
export function lotsDeTextes(textes, maxTextes = 100, maxCaracteres = 200000) {
  const lots = [];
  let lot = [];
  let taille = 0;
  for (const t of Array.isArray(textes) ? textes : []) {
    const n = String(t).length;
    if (lot.length && (lot.length >= maxTextes || taille + n > maxCaracteres)) {
      lots.push(lot);
      lot = [];
      taille = 0;
    }
    lot.push(t);
    taille += n;
  }
  if (lot.length) lots.push(lot);
  return lots;
}

/**
 * Jetons facturés d'une réponse de vecteurs (forme d'OpenAI : `usage.prompt_tokens`, sinon `total_tokens`).
 * @param {unknown} reponse
 * @returns {number}
 */
export function lireUsage(reponse) {
  const u = reponse && typeof reponse === 'object' ? /** @type {{ usage?: Record<string, unknown> }} */ (reponse).usage : null;
  const n = Number(u?.prompt_tokens ?? u?.total_tokens ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Vecteurs d'une réponse (forme d'OpenAI : `data[{ index, embedding }]`), remis dans l'ordre des textes envoyés.
 * Rend `null` dès que le nombre, un index, une dimension ou une valeur ne sont pas ceux attendus : on n'enregistre
 * jamais un vecteur faux.
 * @param {unknown} reponse
 * @param {number} nombre textes envoyés
 * @param {number} dimension dimension du modèle
 * @returns {number[][]|null}
 */
export function lireVecteurs(reponse, nombre, dimension) {
  const data = reponse && typeof reponse === 'object' ? /** @type {{ data?: unknown }} */ (reponse).data : null;
  if (!Array.isArray(data) || data.length !== nombre) return null;
  /** @type {Array<number[]|undefined>} */
  const sortie = new Array(nombre);
  for (const d of data) {
    const i = d?.index;
    const v = d?.embedding;
    if (!Number.isInteger(i) || i < 0 || i >= nombre || sortie[i] !== undefined) return null;
    if (!Array.isArray(v) || v.length !== dimension || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
    sortie[i] = v;
  }
  return /** @type {number[][]} */ (sortie);
}

/**
 * Coût d'un appel de vecteurs en dollars, `null` pour un modèle sans tarif connu (coût inconnu, jamais 0 inventé).
 * @param {string} cleModele
 * @param {number} jetons
 * @returns {number|null}
 */
export function coutVecteursUsd(cleModele, jetons) {
  const tarif = TARIFS_VECTEURS[cleModele];
  if (typeof tarif !== 'number') return null;
  return (Math.max(0, Number(jetons) || 0) / 1_000_000) * tarif;
}
