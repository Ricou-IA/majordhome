// node --test scripts/devis-prime-bords.test.mjs — cas limites d'un devis qui porte une prime CEE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeQuoteTotals } from '../src/lib/devisCalculs.js';
import { buildDevisDocumentModel } from '../src/lib/devisDocumentModel.js';
import { lignesApercu } from '../src/lib/devisApercu.js';
import { insererLignesOffre } from '../src/lib/catalogue/offreRapprochement.js';
import { typeChapitreDeduit } from '../src/lib/devisConfig.js';

const titre = (designation) => ({ line_type: 'section_title', designation });
const travaux = (prix, extra = {}) => ({ line_type: 'product', designation: 'PAC', quantity: 1, unit_price_ht: prix, tva_rate: 5.5, ...extra });
const prime = (montant, extra = {}) => ({ line_type: 'product', designation: 'Prime CEE', reference: 'BAR-TH-171', quantity: 1, unit_price_ht: -montant, tva_rate: 0, ...extra });

test('import d’offre : rien ne se range sous la prime, un chapitre ajouté passe avant elle', () => {
  const lines = [titre('Équipement'), travaux(1000), titre('Aides'), prime(200)];
  const opts = { typeDe: typeChapitreDeduit, titreSecours: 'Autres fournitures' };
  const nouvelle = { line_type: 'product', designation: 'Vanne', quantity: 1, unit_price_ht: 30, tva_rate: 5.5 };
  // seul le chapitre de la prime est « libre » : la ligne libre n’y va pas, elle a son propre chapitre
  for (const nature of ['main', 'accessory', 'consumable', 'stock', 'main_oeuvre']) {
    const r = insererLignesOffre(lines, [{ line: nouvelle, nature }], opts);
    assert.deepEqual(r.slice(-2), lines.slice(-2), nature);
    assert.equal(r.filter((l) => l === nouvelle).length, 1, nature);
  }
  const sansChapitre = insererLignesOffre([titre('Aides'), prime(200)], [{ line: nouvelle, nature: 'accessoire' }], opts);
  assert.deepEqual(sansChapitre.map((l) => l.designation), ['Autres fournitures', 'Vanne', 'Aides', 'Prime CEE']);
});

test('aperçu pendant la saisie : le total d’une ligne suit le prix saisi, pas le total enregistré', () => {
  const lines = [travaux(1000, { total_ht: 900 }), titre('Aides'), prime(300, { total_ht: -200 })];
  const apercu = lignesApercu(lines);
  const m = buildDevisDocumentModel({ quote: {}, lines: apercu, totals: computeQuoteTotals(lines, 0), company: {} });
  assert.equal(m.tableau.chapitres.at(-1).lignes[0].total, '-300,00 €');
  assert.equal(lines[0].total_ht, 900, 'les lignes du devis ne sont pas modifiées');
});

test('prime supérieure au HT, remise globale : un seul signe sur la remise', () => {
  const lines = [travaux(100), titre('Aides'), prime(300)];
  const m = buildDevisDocumentModel({ quote: { global_discount_percent: 10 }, lines, totals: computeQuoteTotals(lines, 10), company: {} });
  // la remise ne porte que sur les travaux (Eric 2026-12-24) : 10 % de 100 €, la prime n'est pas remisée
  assert.equal(m.totaux.lignes.find((l) => /^Remise/.test(l.libelle)).valeur, '-10,00 €');
  const normal = buildDevisDocumentModel({ quote: { global_discount_percent: 10 }, lines: [travaux(100)], totals: computeQuoteTotals([travaux(100)], 10), company: {} });
  assert.equal(normal.totaux.lignes.find((l) => /^Remise/.test(l.libelle)).valeur, '-10,00 €');
});

test('net HT presque nul et remise globale : la TVA des travaux garde la remise', () => {
  const t = computeQuoteTotals([travaux(10000), prime(9999.97)], 10);
  assert.equal(t.total_tva, 495);
});

test('la TVA de la prime vaut 0, jamais « -0 »', () => {
  const t = computeQuoteTotals([travaux(1000), prime(300)], 0);
  assert.equal(Object.is(t.tva_breakdown.find((x) => x.rate === 0).tva_amount, 0), true);
});

test('synthèse : « Dont CEE déduit » juste sous le Total HT, au montant de la ligne de prime', () => {
  const modele = (lines, remise = 0) => buildDevisDocumentModel({ quote: { global_discount_percent: remise }, lines, totals: computeQuoteTotals(lines, remise), company: {} }).totaux.lignes;
  const avec = modele([travaux(20505.17), titre('Aides'), prime(4258.8)], 5);
  const ht = avec.findIndex((l) => l.libelle === 'Total HT');
  assert.deepEqual(avec[ht + 1], { libelle: 'Dont CEE déduit', valeur: '4 258,80 €', gras: false });
  assert.equal(avec.find((l) => /^Remise/.test(l.libelle)).libelle, 'Remise (5 % des travaux)');
  assert.equal(avec[ht].valeur, '15 221,11 €');
  assert.equal(avec.at(-1).valeur, '16 292,51 €');
  // une remise commerciale négative n'est pas une prime, un devis sans prime garde sa synthèse
  const remiseCommerciale = { line_type: 'product', designation: 'Geste commercial', quantity: 1, unit_price_ht: -100, tva_rate: 0 };
  assert.equal(modele([travaux(1000), remiseCommerciale]).some((l) => /CEE/.test(l.libelle)), false);
});

test('remise globale : sur les travaux seuls, la prime est déduite en entier', () => {
  const lines = [travaux(20505.17), titre('Aides'), prime(4258.8)];
  const t = computeQuoteTotals(lines, 5);
  assert.deepEqual([Math.round(t.subtotal_ht * 100) / 100, t.discount_amount, t.total_ht, t.total_tva, t.total_ttc], [16246.37, 1025.26, 15221.11, 1071.4, 16292.51]);
  // le net à payer = travaux remisés TTC, moins la prime
  assert.equal(t.total_ttc, Math.round((computeQuoteTotals([travaux(20505.17)], 5).total_ttc - 4258.8) * 100) / 100);
  assert.deepEqual(t.tva_breakdown.find((x) => x.rate === 0), { rate: 0, base_ht: -4258.8, tva_amount: 0 });
});

test('remise globale : des travaux à 0 % de TVA à côté de la prime sont remisés, elle non', () => {
  const t = computeQuoteTotals([travaux(1000, { tva_rate: 0 }), prime(300)], 10);
  assert.equal(t.tva_breakdown.find((x) => x.rate === 0).base_ht, 600);
  assert.equal(t.total_ttc, 600);
});
