// src/lib/devisMiseEnPage.js
// Mise en page du devis entre deux chapitres (Eric 2026-12-23) : un saut de page (« + ») et un sous-total (« € »).
// Module PUR, testé (scripts/devis-mise-en-page.test.mjs). Les deux sont portés par la ligne de titre du chapitre qui
// PRÉCÈDE (`page_break_after`, `subtotal_after`), comme `hide_prices` et `kit_label` : ils le suivent quand on le
// déplace. Présentation seule : ni les totaux du devis, ni ce qui part dans Pennylane n'en dépendent.
import { kitDe } from './devisKit.js';

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

/**
 * Colonnes de `quote_lines` qui appartiennent au chapitre, telles qu'elles s'enregistrent : portées par la ligne de
 * titre, neutres sur toute autre ligne.
 * @param {{ line_type?: string, hide_prices?: boolean, kit_label?: string | null, page_break_after?: boolean, subtotal_after?: boolean }} line
 */
export function proprietesChapitre(line) {
  const titre = line?.line_type === 'section_title';
  return {
    hide_prices: titre && line.hide_prices === true,
    kit_label: titre ? kitDe(line) : null,
    page_break_after: titre && line.page_break_after === true,
    subtotal_after: titre && line.subtotal_after === true,
  };
}

/**
 * Montant HT de chaque sous-total demandé : les chapitres depuis le sous-total précédent, avant remise globale.
 * `null` : aucun sous-total demandé après ce chapitre, ou aucune ligne à additionner.
 * @param {Array<{ lignes: object[], sous_total_ht: number, sous_total_apres: boolean }>} groupes chapitres(lines)
 * @returns {Array<number | null>}
 */
export function sousTotauxHt(groupes) {
  let cumul = 0;
  let nbLignes = 0;
  return groupes.map((g) => {
    cumul += g.sous_total_ht;
    nbLignes += g.lignes.length;
    if (!g.sous_total_apres || nbLignes === 0) return null;
    const montant = round2(cumul);
    cumul = 0;
    nbLignes = 0;
    return montant;
  });
}

/**
 * Ce qui s'imprime à la fin de chaque chapitre. Un chapitre vide n'est pas imprimé : son sous-total et son saut
 * passent au dernier chapitre imprimé avant lui. Jamais de saut après le dernier chapitre imprimé (les totaux
 * partiraient seuls sur une page).
 * @param {Array<{ lignes: object[], sous_total_ht: number, sous_total_apres: boolean, saut_apres: boolean }>} groupes
 * @returns {Array<{ sous_total_ht: number | null, saut: boolean }>}
 */
export function finsImprimees(groupes) {
  const montants = sousTotauxHt(groupes);
  const fins = groupes.map(() => ({ sous_total_ht: null, saut: false }));
  let dernier = -1;
  groupes.forEach((g, i) => {
    if (g.lignes.length) dernier = i;
    if (dernier < 0) return;
    if (montants[i] !== null) fins[dernier].sous_total_ht = montants[i];
    if (g.saut_apres) fins[dernier].saut = true;
  });
  if (dernier >= 0) fins[dernier].saut = false;
  return fins;
}

/**
 * Chapitres du document découpés à chaque saut de page. Toujours au moins un morceau, même vide.
 * @template {{ saut_avant: boolean }} C
 * @param {C[]} chaps chapitres imprimés du modèle de document
 * @returns {C[][]}
 */
export function morceauxDuTableau(chaps) {
  const out = [[]];
  for (const c of chaps) {
    if (c.saut_avant) out.push([]);
    out[out.length - 1].push(c);
  }
  return out;
}
