// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/pennylaneLignesDevis.js — ne pas éditer.
// src/lib/pennylaneLignesDevis.js — lecture des lignes d'un devis Pennylane (API V2) au format du miroir
// `majordhome.pennylane_quote_lines`. Module PUR (aucun import), copié pour Deno par
// `npm run sync:tournee-engine` (supabase/functions/_shared/pennylaneLignesDevis.js) : toute modif ⇒ sync
// + redéployer `pennylane-quotes-sweep`. Testé : scripts/pennylane-lignes-devis.test.mjs.
// Spec : docs/superpowers/specs/2026-12-04-devis-lecture-unique-majordhome-pennylane-design.md

/**
 * Une ligne du miroir (une ligne de devis Pennylane, ou une section devenue titre de chapitre).
 * @typedef {Object} LigneMiroir
 * @property {number} pennylane_line_id
 * @property {'product'|'section_title'} line_type
 * @property {number} sort_order
 * @property {number|null} section_rank
 * @property {string} designation
 * @property {string|null} description
 * @property {string|null} unit
 * @property {number|null} quantity
 * @property {number|null} unit_price_ht
 * @property {string|null} discount_type
 * @property {number|null} discount_value
 * @property {string|null} vat_code
 * @property {number|null} tva_rate
 * @property {number|null} total_ht
 * @property {number|null} total_tva
 * @property {number|null} total_ttc
 * @property {number|null} pennylane_product_id
 * @property {string|null} pl_updated_at
 */

const TAUX_CONNUS = Object.freeze({ FR_55: 5.5, exempt: 0 });

/**
 * Taux de TVA (en %) d'un code Pennylane : `FR_200` → 20, `FR_055` → 5.5, `exempt` → 0.
 * Un code qui n'est pas un taux français reconnu rend `null`, jamais 0 deviné.
 * @param {string|number|null|undefined} code
 * @returns {number|null}
 */
export function tauxTva(code) {
  if (code == null || code === '') return null;
  if (typeof code === 'number') return Number.isFinite(code) ? code : null;
  if (Object.prototype.hasOwnProperty.call(TAUX_CONNUS, code)) return TAUX_CONNUS[code];
  const m = /^FR_(\d{1,3})$/.exec(String(code));
  if (!m) return null;
  const n = Number(m[1]);
  return n <= 300 ? n / 10 : null;
}

/**
 * Nombre d'une valeur Pennylane (souvent une chaîne). Vide ou illisible → `null`.
 * @param {string|number|null|undefined} v
 * @returns {number|null}
 */
export function nombre(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

/** @param {any} v @returns {string|null} */
function texte(v) {
  return v == null ? null : String(v);
}

/** @param {any} noeud @returns {string} */
function texteDuNoeud(noeud) {
  if (!noeud || typeof noeud !== 'object') return '';
  if (typeof noeud.text === 'string') return noeud.text;
  return Array.isArray(noeud.children) ? noeud.children.map(texteDuNoeud).join('') : '';
}

/**
 * Texte simple d'un champ Pennylane. Désignations, descriptions et titres de section arrivent souvent en texte enrichi
 * (`[{"type":"paragraph","children":[{"text":"…","bold":true}]}]`) : un paragraphe par ligne, marques de mise en
 * forme ignorées, paragraphes vides de début et de fin retirés. Un texte qui n'est pas du texte enrichi reste tel quel.
 * @param {string|null|undefined} v
 * @returns {string|null}
 */
export function texteSimple(v) {
  if (v == null) return null;
  const brut = String(v);
  if (!brut.trimStart().startsWith('[')) return brut;
  let noeuds;
  try { noeuds = JSON.parse(brut); } catch { return brut; }
  if (!Array.isArray(noeuds) || noeuds.length === 0
    || !noeuds.every((n) => n && typeof n === 'object' && Array.isArray(n.children))) return brut;
  const paragraphes = noeuds.map(texteDuNoeud);
  while (paragraphes.length && paragraphes[0].trim() === '') paragraphes.shift();
  while (paragraphes.length && paragraphes[paragraphes.length - 1].trim() === '') paragraphes.pop();
  return paragraphes.join('\n');
}

/** @param {any} a @param {any} b @returns {number} */
function parRang(a, b) {
  const ra = a.rank ?? Number.MAX_SAFE_INTEGER;
  const rb = b.rank ?? Number.MAX_SAFE_INTEGER;
  return ra !== rb ? ra - rb : (a.id ?? 0) - (b.id ?? 0);
}

/** @param {any} l @returns {Omit<LigneMiroir, 'sort_order'>} */
function lireLigne(l) {
  const remise = l.discount && typeof l.discount === 'object' ? l.discount : null;
  return {
    pennylane_line_id: Number(l.id),
    line_type: 'product',
    section_rank: l.section_rank ?? null,
    designation: texteSimple(l.label) ?? '',
    description: texteSimple(l.description),
    unit: texte(l.unit),
    quantity: nombre(l.quantity),
    unit_price_ht: nombre(l.raw_currency_unit_price),
    discount_type: remise?.type ?? null,
    discount_value: nombre(remise?.value),
    vat_code: texte(l.vat_rate),
    tva_rate: tauxTva(l.vat_rate),
    total_ht: nombre(l.currency_amount_before_tax),
    total_tva: nombre(l.currency_tax),
    total_ttc: nombre(l.currency_amount ?? l.amount),
    pennylane_product_id: l.product?.id != null ? Number(l.product.id) : null,
    pl_updated_at: texte(l.updated_at),
  };
}

/** @param {any} s @returns {Omit<LigneMiroir, 'sort_order'>} */
function lireSection(s) {
  return {
    pennylane_line_id: Number(s.id),
    line_type: 'section_title',
    section_rank: s.rank ?? null,
    designation: texteSimple(s.title) ?? '',
    description: texteSimple(s.description),
    unit: null, quantity: null, unit_price_ht: null, discount_type: null, discount_value: null,
    vat_code: null, tva_rate: null, total_ht: null, total_tva: null, total_ttc: null,
    pennylane_product_id: null,
    pl_updated_at: texte(s.updated_at),
  };
}

/**
 * Lignes d'un devis au format du miroir, dans l'ordre du PDF : lignes sans section d'abord, puis chaque
 * section (par `rank`) suivie de ses lignes (par `rank`). Une ligne dont la section n'est pas connue reste
 * dans le devis, après les sections, sans titre. `sort_order` = 0, 1, 2…
 * @param {any[]} lignes réponses brutes de /quotes/{id}/invoice_lines
 * @param {any[]} sections réponses brutes de /quotes/{id}/invoice_line_sections
 * @returns {LigneMiroir[]}
 */
export function lignesDuDevis(lignes, sections) {
  const secs = [...(sections ?? [])].sort(parRang);
  const rangsConnus = new Set(secs.map((s) => s.rank));
  const toutes = lignes ?? [];
  const sansSection = toutes.filter((l) => l.section_rank == null).sort(parRang);
  const orphelines = toutes
    .filter((l) => l.section_rank != null && !rangsConnus.has(l.section_rank))
    .sort((a, b) => (a.section_rank - b.section_rank) || parRang(a, b));

  /** @type {Omit<LigneMiroir, 'sort_order'>[]} */
  const ordre = sansSection.map(lireLigne);
  for (const s of secs) {
    ordre.push(lireSection(s));
    toutes.filter((l) => l.section_rank === s.rank).sort(parRang).forEach((l) => ordre.push(lireLigne(l)));
  }
  orphelines.forEach((l) => ordre.push(lireLigne(l)));
  return ordre.map((l, i) => ({ ...l, sort_order: i }));
}

/**
 * Écart (au centime) entre la somme HT des lignes et le HT du devis ; `null` si le total est inconnu.
 * Une remise globale du devis peut l'expliquer : c'est un signal, jamais un refus.
 * @param {LigneMiroir[]} lignes
 * @param {number|null} totalHtDevis
 * @returns {number|null}
 */
export function ecartTotal(lignes, totalHtDevis) {
  if (totalHtDevis == null || !Number.isFinite(Number(totalHtDevis))) return null;
  const somme = lignes
    .filter((l) => l.line_type === 'product')
    .reduce((acc, l) => acc + (l.total_ht ?? 0), 0);
  return Math.round(Math.abs(somme - Number(totalHtDevis)) * 100) / 100;
}

/**
 * Faut-il lire les sections ? Seulement si une ligne en cite une.
 * @param {any[]} lignes
 * @returns {boolean}
 */
export function besoinDesSections(lignes) {
  return (lignes ?? []).some((l) => l.section_rank != null);
}

/**
 * Curseur de la page suivante d'une liste Pennylane V2 (`{ items, has_more, next_cursor }`), sinon `null`.
 * @param {{ has_more?: boolean, next_cursor?: string|null }|null|undefined} reponse
 * @returns {string|null}
 */
export function pagesSuivantes(reponse) {
  if (!reponse || reponse.has_more !== true) return null;
  return typeof reponse.next_cursor === 'string' && reponse.next_cursor !== '' ? reponse.next_cursor : null;
}

/**
 * Mode du relevé des lignes, lu dans le secret `MDH_PL_QUOTE_LINES` : `mesure` (lit, n'écrit rien), `ecrire`, sinon
 * `off` (aucun appel). Une valeur mal écrite vaut `off` : on n'écrit jamais par erreur.
 * @param {string|undefined|null} valeur
 * @returns {'off'|'mesure'|'ecrire'}
 */
export function MODE_LIGNES(valeur) {
  return valeur === 'mesure' || valeur === 'ecrire' ? valeur : 'off';
}
