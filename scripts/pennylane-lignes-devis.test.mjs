// scripts/pennylane-lignes-devis.test.mjs — lecture des lignes de devis Pennylane (module pur).
// Spec : docs/superpowers/specs/2026-12-04-devis-lecture-unique-majordhome-pennylane-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tauxTva,
  nombre,
  lignesDuDevis,
  ecartTotal,
  besoinDesSections,
  pagesSuivantes,
  MODE_LIGNES,
  texteSimple,
} from '../src/lib/pennylaneLignesDevis.js';

test('tauxTva lit les codes Pennylane, inconnu = null (jamais 0 deviné)', () => {
  assert.equal(tauxTva('FR_200'), 20);
  assert.equal(tauxTva('FR_100'), 10);
  assert.equal(tauxTva('FR_055'), 5.5);
  assert.equal(tauxTva('FR_55'), 5.5);
  assert.equal(tauxTva('FR_21'), 2.1);
  assert.equal(tauxTva('exempt'), 0);
  assert.equal(tauxTva('FR_999'), null);
  assert.equal(tauxTva('DE_190'), null);
  assert.equal(tauxTva(''), null);
  assert.equal(tauxTva(null), null);
  assert.equal(tauxTva(undefined), null);
  assert.equal(tauxTva(5.5), 5.5);
});

test('nombre convertit les chaînes de Pennylane', () => {
  assert.equal(nombre('12'), 12);
  assert.equal(nombre('12.50'), 12.5);
  assert.equal(nombre(3), 3);
  assert.equal(nombre(''), null);
  assert.equal(nombre('abc'), null);
  assert.equal(nombre(undefined), null);
  assert.equal(nombre(null), null);
});

const ligne = (id, section_rank, rank, extra = {}) => ({
  id, label: `L${id}`, description: '', section_rank, rank,
  quantity: '1', raw_currency_unit_price: '10', discount: { type: 'relative', value: '0' },
  vat_rate: 'FR_200', currency_amount_before_tax: '10', currency_tax: '2', currency_amount: '12',
  product: null, unit: 'piece', updated_at: '2026-12-01T10:00:00Z', ...extra,
});

test('lignesDuDevis range les lignes dans l’ordre du PDF, sections en titres', () => {
  const sections = [
    { id: 501, title: 'POÊLE', description: null, rank: 1 },
    { id: 500, title: 'FUMISTERIE', description: 'conduit', rank: 0 },
  ];
  const lignes = [
    ligne(4, 1, 1),
    ligne(2, 0, 2),
    ligne(1, null, null),
    ligne(3, 0, 1),
  ];
  const r = lignesDuDevis(lignes, sections);
  assert.deepEqual(r.map((l) => [l.line_type, l.pennylane_line_id]), [
    ['product', 1],
    ['section_title', 500],
    ['product', 3],
    ['product', 2],
    ['section_title', 501],
    ['product', 4],
  ]);
  assert.deepEqual(r.map((l) => l.sort_order), [0, 1, 2, 3, 4, 5]);
  const titre = r[1];
  assert.equal(titre.designation, 'FUMISTERIE');
  assert.equal(titre.description, 'conduit');
  assert.equal(titre.section_rank, 0);
  assert.equal(titre.total_ht, null);
  assert.equal(titre.quantity, null);
});

test('lignesDuDevis lit chaque champ d’une ligne', () => {
  const [l] = lignesDuDevis([{
    id: 9, label: 'Poêle Hitachi', description: 'Détail', section_rank: null, rank: 1,
    quantity: '2', raw_currency_unit_price: '100.00', discount: { type: 'relative', value: '10' },
    vat_rate: 'FR_55', currency_amount_before_tax: '180.00', currency_tax: '9.90', currency_amount: '189.90',
    product: { id: 42, url: 'x' }, unit: null, updated_at: '2026-12-01T10:00:00Z',
  }], []);
  assert.equal(l.pennylane_line_id, 9);
  assert.equal(l.line_type, 'product');
  assert.equal(l.designation, 'Poêle Hitachi');
  assert.equal(l.description, 'Détail');
  assert.equal(l.quantity, 2);
  assert.equal(l.unit, null);
  assert.equal(l.unit_price_ht, 100);
  assert.equal(l.discount_type, 'relative');
  assert.equal(l.discount_value, 10);
  assert.equal(l.vat_code, 'FR_55');
  assert.equal(l.tva_rate, 5.5);
  assert.equal(l.total_ht, 180);
  assert.equal(l.total_tva, 9.9);
  assert.equal(l.total_ttc, 189.9);
  assert.equal(l.pennylane_product_id, 42);
  assert.equal(l.pl_updated_at, '2026-12-01T10:00:00Z');
});

test('code TVA inconnu : code gardé, taux null', () => {
  const [l] = lignesDuDevis([ligne(1, null, 0, { vat_rate: 'FR_999' })], []);
  assert.equal(l.vat_code, 'FR_999');
  assert.equal(l.tva_rate, null);
});

test('une ligne dont la section manque reste dans le devis, sans titre', () => {
  const r = lignesDuDevis([ligne(1, 7, 0), ligne(2, null, 0)], []);
  assert.equal(r.length, 2);
  assert.ok(r.every((l) => l.line_type === 'product'));
});

test('ecartTotal compare la somme HT des lignes au total du devis', () => {
  const r = lignesDuDevis([
    ligne(1, null, 0, { currency_amount_before_tax: '180' }),
    ligne(2, null, 1, { currency_amount_before_tax: '20' }),
  ], [{ id: 5, title: 'T', description: null, rank: 0 }]);
  assert.equal(ecartTotal(r, 200), 0);
  assert.equal(ecartTotal(r, 250), 50);
  assert.equal(ecartTotal(r, null), null);
});

test('besoinDesSections : seulement si une ligne porte un section_rank', () => {
  assert.equal(besoinDesSections([{ section_rank: null }]), false);
  assert.equal(besoinDesSections([]), false);
  assert.equal(besoinDesSections([{ section_rank: 0 }]), true);
});

test('pagesSuivantes : curseur seulement s’il reste des pages', () => {
  assert.equal(pagesSuivantes({ has_more: true, next_cursor: 'x' }), 'x');
  assert.equal(pagesSuivantes({ has_more: false, next_cursor: 'x' }), null);
  assert.equal(pagesSuivantes({ has_more: true, next_cursor: null }), null);
  assert.equal(pagesSuivantes(null), null);
});

test('MODE_LIGNES : off sauf mesure / ecrire écrits tels quels', () => {
  assert.equal(MODE_LIGNES(undefined), 'off');
  assert.equal(MODE_LIGNES(''), 'off');
  assert.equal(MODE_LIGNES('mesure'), 'mesure');
  assert.equal(MODE_LIGNES('ecrire'), 'ecrire');
  assert.equal(MODE_LIGNES('ECRIRE'), 'off');
  assert.equal(MODE_LIGNES('true'), 'off');
});

// Pennylane range désignations, descriptions et titres de section en texte enrichi (paragraphes, gras…).
const enrichi = (...paras) => JSON.stringify(paras.map((p) => ({
  type: 'paragraph', children: (Array.isArray(p) ? p : [p]).map((t) => (typeof t === 'string' ? { text: t } : t)),
})));

test('texteSimple : un paragraphe par ligne, marques ignorées, texte simple inchangé', () => {
  assert.equal(texteSimple(enrichi('Modèle YUTAMPO', '270 LITRES')), 'Modèle YUTAMPO\n270 LITRES');
  assert.equal(texteSimple(enrichi(['CUVE ', { text: 'INOX', bold: true }, ' R32'])), 'CUVE INOX R32');
  assert.equal(texteSimple(enrichi('', 'COP 3.2', '')), 'COP 3.2', 'paragraphes vides de début et de fin retirés');
  assert.equal(texteSimple(enrichi('A', '', 'B')), 'A\n\nB', 'un paragraphe vide au milieu reste un saut');
  assert.equal(texteSimple('sole pour foyer800'), 'sole pour foyer800');
  assert.equal(texteSimple('[pas du JSON'), '[pas du JSON');
  assert.equal(texteSimple('[1, 2]'), '[1, 2]', 'un tableau qui n’est pas du texte enrichi reste tel quel');
  assert.equal(texteSimple(''), '');
  assert.equal(texteSimple(null), null);
});

test('lignesDuDevis : désignation, description et sections en texte simple', () => {
  const lignes = lignesDuDevis(
    [{ id: 1, rank: 1, section_rank: 0, label: enrichi('BALLON HITACHI'), description: enrichi('Modèle YUTAMPO', '270 L') }],
    [{ id: 9, rank: 0, title: enrichi('ACCESSOIRE POSE'), description: enrichi('Fourni et posé') }],
  );
  assert.equal(lignes[0].designation, 'ACCESSOIRE POSE');
  assert.equal(lignes[0].description, 'Fourni et posé');
  assert.equal(lignes[1].designation, 'BALLON HITACHI');
  assert.equal(lignes[1].description, 'Modèle YUTAMPO\n270 L');
});
