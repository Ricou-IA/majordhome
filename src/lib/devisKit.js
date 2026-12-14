// src/lib/devisKit.js
// Chapitre de devis affiché au client « sous forme de kit » (Eric 2026-12-14) — module PUR, aucun import.
// Le libellé du kit est porté par la ligne de titre du chapitre (`kit_label`) : vide = chapitre détaillé.
// Le document client ne montre alors qu'une ligne à ce libellé ; les lignes d'articles restent dans Arpet.
// Testé par scripts/devis-kit.test.mjs.

/**
 * Libellé du kit d'un chapitre, ou null si le chapitre s'affiche en détail.
 * @param {{ kit_label?: string | null } | null | undefined} titre ligne `section_title`
 * @returns {string | null}
 */
export function kitDe(titre) {
  const s = String(titre?.kit_label ?? '').trim();
  return s || null;
}

/** Valeur la plus fréquente d'une liste (la première rencontrée en cas d'égalité), ou null. */
function majoritaire(valeurs) {
  const n = new Map();
  for (const v of valeurs) n.set(v, (n.get(v) || 0) + 1);
  let best = null;
  for (const [v, c] of n) if (best === null || c > n.get(best)) best = v;
  return best;
}

/**
 * Libellé proposé à la coche : « Kit Conduit <gamme> / Ø <diamètre> ». La gamme est le préfixe le plus fréquent des
 * désignations (« PTR30+ LAQ - ELT DROIT - D 150 » → « PTR30+ LAQ »), le diamètre celui du métré sinon le « D nnn »
 * le plus fréquent. Ce qui ne se déduit pas est omis : l'opérateur complète, le libellé reste modifiable.
 * @param {Array<{ designation?: string }>} lignes lignes d'articles du chapitre
 * @param {number | string | null} [diametre] Ø du relevé du métré, s'il y en a un
 * @returns {string}
 */
export function libelleKitConduit(lignes, diametre = null) {
  const designations = (lignes || []).map((l) => String(l?.designation || '')).filter(Boolean);
  const gamme = majoritaire(designations.map((d) => d.split(' - ')[0].trim()).filter((g, i) => g && g !== designations[i].trim()));
  const d = Number(diametre) > 0
    ? Number(diametre)
    : majoritaire(designations.map((x) => x.match(/\bD\s?(\d{2,3})\b/)?.[1]).filter(Boolean));
  const detail = [gamme, d ? `Ø ${d}` : null].filter(Boolean).join(' / ');
  return detail ? `Kit Conduit ${detail}` : 'Kit Conduit';
}
