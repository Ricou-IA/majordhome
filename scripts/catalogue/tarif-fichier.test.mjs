// Import d'un tarif fournisseur depuis un fichier : préparation, lots, enchaînement, messages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  preparerTarif, categorieDuTarif, nombreDuTarif, decouperEnLots, importerTarif, messageErreurTarif, bilanTarif,
  TAILLE_LOT_TARIF, CATEGORIES_TARIF,
} from '../../src/lib/catalogue/tarifFichier.js';

test('catégories : synonymes, valeurs de la base, vide, inconnue', () => {
  assert.deepEqual(categorieDuTarif('Pièces de rechange'), { categorie: 'piece_detachee', reconnue: true });
  assert.deepEqual(categorieDuTarif('Pompe à chaleur'), { categorie: 'chauffage', reconnue: true });
  assert.deepEqual(categorieDuTarif('borne_recharge'), { categorie: 'borne_recharge', reconnue: true });
  assert.deepEqual(categorieDuTarif('Poêles'), { categorie: 'poele', reconnue: true });
  assert.deepEqual(categorieDuTarif(''), { categorie: null, reconnue: true });
  assert.deepEqual(categorieDuTarif('Robinetterie'), { categorie: null, reconnue: false });
  for (const c of CATEGORIES_TARIF) assert.equal(categorieDuTarif(c).categorie, c);
});

test('nombres de tableur', () => {
  assert.equal(nombreDuTarif('1 234,50'), 1234.5);
  assert.equal(nombreDuTarif('68 %'), 68);
  assert.equal(nombreDuTarif('12.5'), 12.5);
  assert.ok(Number.isNaN(nombreDuTarif('')));
  assert.ok(Number.isNaN(nombreDuTarif('abc')));
});

test('préparation : prix, remise décimale, écarts comptés, rien d’avalé', () => {
  const prep = preparerTarif([
    { name: 'Chaudière A', reference: 'R1', tarifPublic: '1000', tauxRemise: '0.25', category: 'Chauffage', codeEan: '4007953000000', codeFamille: 'GC' },
    { name: 'Joint', reference: 'R2', tarifPublic: '10', tauxRemise: '', category: 'Pièces de rechange' },
    { name: 'Sans réf', reference: '', tarifPublic: '5' },
    { name: 'Doublon', reference: 'R1', tarifPublic: '999' },
    { name: 'Sans prix', reference: 'R3', category: 'Robinetterie', sellingPriceHt: '50' },
    { name: '', reference: 'R4' }, // ligne vide du tableur
  ]);
  assert.equal(prep.lignes.length, 3);
  const [a, b, c] = prep.lignes;
  assert.equal(a.purchase_price_ht, 750);
  assert.equal(a.taux_remise, 25);
  assert.equal(a.selling_price_ht_defaut, 1000);
  assert.equal(a.category, 'chauffage');
  assert.equal(a.code_ean, '4007953000000');
  assert.equal(a.code_famille, 'GC');
  assert.equal(b.purchase_price_ht, 10);
  assert.equal(b.category, 'piece_detachee');
  assert.equal(c.purchase_price_ht, 0);
  assert.equal(c.selling_price_ht_defaut, 50);
  assert.equal(c.category, null);
  assert.deepEqual(prep.ecartees, { sansReference: 1, enDouble: 1 });
  assert.deepEqual(prep.categoriesInconnues, ['Robinetterie']);
  assert.equal(prep.sansPrix, 1);
  // aucune clé hors de la liste fermée de la base
  const permises = new Set(['reference', 'name', 'brand', 'gamme', 'category', 'purchase_price_ht', 'selling_price_ht_defaut',
    'tarif_public', 'taux_remise', 'default_tva_rate', 'code_ean', 'code_famille', 'diametre']);
  for (const l of prep.lignes) for (const k of Object.keys(l)) assert.ok(permises.has(k), k);
});

test('lots', () => {
  const lignes = Array.from({ length: TAILLE_LOT_TARIF * 2 + 1 }, (_, i) => ({ reference: `R${i}` }));
  const lots = decouperEnLots(lignes);
  assert.equal(lots.length, 3);
  assert.equal(lots[2].length, 1);
  assert.ok(TAILLE_LOT_TARIF <= 500); // plafond de supplier_tarif_import_lot
});

test('enchaînement : tout passe puis fin', async () => {
  const lignes = Array.from({ length: 650 }, (_, i) => ({ reference: `R${i}` }));
  const vus = [];
  const r = await importerTarif({
    lignes,
    envoyerLot: async (lot) => { vus.push(lot.length); return { articles: { crees: lot.length, rattaches: 0 } }; },
    terminer: async (n) => { assert.equal(n, 650); return { desactives: 4 }; },
  });
  assert.deepEqual(vus, [300, 300, 50]);
  assert.equal(r.ok, true);
  assert.equal(r.articlesCrees, 650);
  assert.equal(r.desactivees, 4);
});

test('enchaînement : un lot refusé arrête tout, la fin n’est jamais appelée', async () => {
  const lignes = Array.from({ length: 650 }, (_, i) => ({ reference: `R${i}` }));
  let fin = false;
  let n = 0;
  const r = await importerTarif({
    lignes,
    envoyerLot: async () => { n += 1; if (n === 2) throw new Error('canceling statement due to statement timeout'); return {}; },
    terminer: async () => { fin = true; },
  });
  assert.equal(r.ok, false);
  assert.equal(r.envoyees, 300);
  assert.equal(fin, false);
  assert.match(messageErreurTarif(r.erreur), /trop de temps/);
  assert.match(bilanTarif({ lignes, ecartees: { sansReference: 0, enDouble: 0 }, sansPrix: 0 }, r), /arrêté après 300 lignes sur 650/);
});

test('messages : codes de la base', () => {
  assert.match(messageErreurTarif({ message: 'articles_edit_required' }), /droit/);
  assert.match(messageErreurTarif({ message: 'import_incomplet' }), /rien n’a été désactivé/);
  assert.equal(messageErreurTarif({ message: 'autre chose' }), 'autre chose');
});
