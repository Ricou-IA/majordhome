// scripts/devis-mise-en-page.test.mjs : saut de page et sous-total entre deux chapitres (src/lib/devisMiseEnPage.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { proprietesChapitre, sousTotauxHt, finsImprimees, morceauxDuTableau } from '../src/lib/devisMiseEnPage.js';
import { buildDevisDocumentModel } from '../src/lib/devisDocumentModel.js';
import { computeQuoteTotals } from '../src/lib/devisCalculs.js';
import { regrouperChapitresPrixMasques } from '../src/lib/pennylaneQuotePayload.js';
import { fmtEur } from '../src/lib/invoiceDocumentModel.js';

const groupe = (ht, extra = {}) => ({ lignes: ht === null ? [] : [{}], sous_total_ht: ht ?? 0, saut_apres: false, sous_total_apres: false, ...extra });
const ST = { sous_total_apres: true };
const SAUT = { saut_apres: true };

test('proprietesChapitre : portées par le titre seul, jamais par une ligne', () => {
  const plein = { hide_prices: true, kit_label: ' Kit ', page_break_after: true, subtotal_after: true };
  assert.deepEqual(proprietesChapitre({ line_type: 'section_title', ...plein }), { ...plein, kit_label: 'Kit' });
  const rien = { hide_prices: false, kit_label: null, page_break_after: false, subtotal_after: false };
  assert.deepEqual(proprietesChapitre({ line_type: 'product', ...plein }), rien);
  assert.deepEqual(proprietesChapitre({ line_type: 'section_title' }), rien);
});

test('sousTotauxHt : chaque sous-total repart du précédent', () => {
  assert.deepEqual(sousTotauxHt([groupe(100), groupe(50.1, ST), groupe(20, ST), groupe(5)]), [null, 150.1, 20, null]);
});

test('sousTotauxHt : rien à additionner, pas de sous-total ; un montant nul ou négatif en est un', () => {
  assert.deepEqual(sousTotauxHt([groupe(null, ST), groupe(10, ST), groupe(null, ST)]), [null, 10, null]);
  assert.deepEqual(sousTotauxHt([groupe(0, ST), groupe(-30, ST)]), [0, -30]);
});

test('finsImprimees : un chapitre vide passe son sous-total et son saut au chapitre imprimé avant lui', () => {
  assert.deepEqual(finsImprimees([groupe(100), groupe(null, { ...ST, ...SAUT }), groupe(20)]), [
    { sous_total_ht: 100, saut: true }, { sous_total_ht: null, saut: false }, { sous_total_ht: null, saut: false },
  ]);
});

test('finsImprimees : pas de saut avant le premier chapitre ni après le dernier (page blanche ou totaux seuls)', () => {
  assert.deepEqual(finsImprimees([groupe(null, SAUT), groupe(10, SAUT), groupe(null)]).map((f) => f.saut), [false, false, false]);
  assert.deepEqual(finsImprimees([]), []);
});

const titre = (designation, extra = {}) => ({ line_type: 'section_title', designation, ...extra });
const ligne = (prix) => ({ line_type: 'product', designation: `Article ${prix}`, quantity: 1, unit_price_ht: prix, tva_rate: 5.5 });
const modele = (lines) => buildDevisDocumentModel({ quote: {}, lines, totals: computeQuoteTotals(lines, 0), company: { name: 'Test' } });

test('document : le sous-total ferme son chapitre, le saut ouvre le chapitre imprimé suivant', () => {
  const lines = [titre('A'), ligne(100), titre('B', { subtotal_after: true, page_break_after: true }), ligne(200), titre('VIDE'), titre('C'), ligne(50)];
  const chaps = modele(lines).tableau.chapitres;
  assert.deepEqual(chaps.map((c) => [c.titre, c.saut_avant, c.sous_total_groupe]), [['A', false, ''], ['B', false, fmtEur(300)], ['C', true, '']]);
});

test('document : kit et prix masqués comptent dans le sous-total', () => {
  const lines = [titre('A', { hide_prices: true }), ligne(100), titre('B', { kit_label: 'Kit', subtotal_after: true }), ligne(200), titre('C'), ligne(1)];
  assert.equal(modele(lines).tableau.chapitres[1].sous_total_groupe, fmtEur(300));
});

test('mise en page seule : ni les totaux ni ce qui part dans Pennylane ne changent', () => {
  const nu = [titre('A'), ligne(100), titre('B'), ligne(200)];
  const mis = nu.map((l) => (l.line_type === 'section_title' ? { ...l, subtotal_after: true, page_break_after: true } : l));
  assert.deepEqual(modele(mis).totaux, modele(nu).totaux);
  const articles = (ls) => regrouperChapitresPrixMasques(ls).filter((l) => l.line_type !== 'section_title');
  assert.deepEqual(articles(mis), articles(nu));
});

test('morceauxDuTableau : un morceau par page demandée, tous les chapitres dans l’ordre', () => {
  const c = (titre, saut_avant = false) => ({ titre, saut_avant });
  const titres = (chaps) => morceauxDuTableau(chaps).map((m) => m.map((x) => x.titre));
  assert.deepEqual(titres([c('A'), c('B', true), c('C'), c('D', true)]), [['A'], ['B', 'C'], ['D']]);
  assert.deepEqual(titres([c('A'), c('B')]), [['A', 'B']]);
  assert.deepEqual(titres([]), [[]]); // devis sans ligne : l'en-tête du tableau s'imprime quand même
});
