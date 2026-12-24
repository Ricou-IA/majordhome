// src/lib/devisAides.js
// La prime CEE dans un devis — module PUR, testé (scripts/devis-aides.test.mjs). Décision d'Eric (2026-12-22) : elle
// se présente « en ligne négative », à 0 % de TVA, dans un chapitre « Aides » en fin de devis. Un devis n'en porte qu'une.
// Rien n'est ajouté en base : la ligne se reconnaît à sa référence (la fiche BAR), son montant négatif et sa TVA nulle.
// Spec : docs/superpowers/specs/2026-12-22-aides-cee-devis-design.md.
import { computeLineTotals, computeQuoteTotals } from './devisCalculs.js';
import { fmtEur } from './invoiceDocumentModel.js';

export const TITRE_CHAPITRE_AIDES = 'Aides';

const estTitre = (l) => l?.line_type === 'section_title';
const estTitreAides = (l) => estTitre(l) && String(l.designation ?? '').trim().toLowerCase() === TITRE_CHAPITRE_AIDES.toLowerCase();
const finDuChapitre = (lines, index) => {
  let fin = index + 1;
  while (fin < lines.length && !estTitre(lines[fin])) fin += 1;
  return fin;
};
const dateFr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

/**
 * Nombre saisi à la main : « 24 000 », « 110,5 », « 8227.2 », et « 32.000 » qui vaut trente-deux mille (un point suivi
 * de trois chiffres sépare des milliers). NaN si vide ou illisible.
 * @param {unknown} saisie
 * @returns {number}
 */
export function nombreSaisi(saisie) {
  let s = String(saisie ?? '').replace(/[\s€]/g, '');
  if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replaceAll('.', '');
  return s === '' ? NaN : Number(s.replace(',', '.'));
}

/**
 * Une ligne de prime CEE. Une remise commerciale négative ou un article n'en est pas une.
 * @param {any} line
 * @returns {boolean}
 */
export function estLigneAide(line) {
  return !!line && !estTitre(line) && String(line.reference ?? '').startsWith('BAR-')
    && Number(line.unit_price_ht) < 0 && Number(line.tva_rate) === 0;
}

/**
 * Montant de la prime déduit du devis, positif ; 0 sans prime. C'est celui de la ligne, que le client lit aussi dans le
 * texte du délégataire : la remise globale, elle, se calcule ensuite sur le net.
 * @param {object[]} lines
 * @returns {number}
 */
export function montantAideDeduit(lines) {
  return Math.round((lines || []).filter(estLigneAide).reduce((s, l) => s - computeLineTotals(l).total_ht, 0) * 100) / 100;
}

/**
 * Ligne de prime prête à poser. `texte` = mention du délégataire, avec ses étiquettes [Montant], [Fiche] et [Date].
 * @param {{ montant: number, fiche: string, date?: string | null, texte?: string }} p `montant` positif, `date` ISO
 * @returns {object}
 */
export function construireLigneAide({ montant, fiche, date = null, texte = '' }) {
  const description = String(texte || '')
    .replaceAll('[Montant]', fmtEur(montant)).replaceAll('[Fiche]', fiche).replaceAll('[Date]', dateFr(date));
  return {
    line_type: 'product', is_freeform: true, designation: `Prime CEE, fiche ${fiche}`, reference: fiche, description,
    quantity: 1, unit: 'forfait', purchase_price_ht: null, unit_price_ht: -Math.abs(montant), tva_rate: 0,
  };
}

/**
 * Devis sans sa prime. Le chapitre « Aides » disparaît s'il ne portait qu'elle ; tout autre chapitre garde son titre.
 * @param {object[]} lines
 * @returns {object[]}
 */
export function retirerLignesAide(lines) {
  const ls = lines || [];
  return ls.filter((l, i) => {
    if (estLigneAide(l)) return false;
    if (!estTitreAides(l)) return true;
    const contenu = ls.slice(i + 1, finDuChapitre(ls, i));
    return !contenu.length || !contenu.every(estLigneAide);
  });
}

/**
 * Pose la prime. Celle du devis est remplacée à sa place : le rang des chapitres ne bouge pas (la bibliothèque désigne le
 * sien par son rang). Sinon elle va dans le chapitre « Aides », créé en fin de devis s'il n'existe pas.
 * @param {object[]} lines
 * @param {object} ligne ligne de `construireLigneAide`
 * @returns {object[]}
 */
export function poserLigneAide(lines, ligne) {
  const place = (lines || []).findIndex(estLigneAide);
  if (place >= 0) return lines.map((l, i) => (i === place ? ligne : l)).filter((l, i) => i === place || !estLigneAide(l));
  const out = [...(lines || [])];
  const i = out.findIndex(estTitreAides);
  if (i < 0) {
    const titre = { line_type: 'section_title', designation: TITRE_CHAPITRE_AIDES, hide_prices: false, quantity: 0, unit_price_ht: 0, tva_rate: 0 };
    return [...out, titre, ligne];
  }
  out.splice(finDuChapitre(out, i), 0, ligne);
  return out;
}

/**
 * Montant corrigé à la main : le signe reste négatif et le montant écrit dans le texte suit. Saisie vide, nulle ou
 * illisible ⇒ ligne inchangée.
 * @param {any} line
 * @param {string | number} saisie
 * @returns {any}
 */
export function changerMontantAide(line, saisie) {
  const n = Math.round(Math.abs(nombreSaisi(saisie)) * 100) / 100;
  if (!Number.isFinite(n) || n === 0) return line;
  const avant = fmtEur(Math.abs(Number(line.unit_price_ht)));
  // « 500,00 € » se lit aussi à la fin de « 1 500,00 € » : on ne remplace qu'un montant entier
  const description = String(line.description || '')
    .replaceAll(avant, (m, debut, texte) => (/\d\s?$/.test(texte.slice(0, debut)) ? m : fmtEur(n)));
  return { ...line, unit_price_ht: -n, description };
}

/**
 * TVA du devis appliquée à toutes les lignes, sauf aux titres et à la prime (toujours à 0 %).
 * @param {object[]} lines
 * @param {number} taux
 * @returns {object[]}
 */
export function appliquerTva(lines, taux) {
  return (lines || []).map((l) => (estTitre(l) || estLigneAide(l) ? l : { ...l, tva_rate: taux }));
}

/**
 * Total TTC des travaux, remise globale déduite, sans la prime : ce que la prime ne doit pas dépasser.
 * @param {object[]} lines
 * @param {number | string} remiseGlobale en %
 * @returns {number}
 */
export function coutTravauxTtc(lines, remiseGlobale) {
  return computeQuoteTotals(retirerLignesAide(lines), remiseGlobale).total_ttc;
}
