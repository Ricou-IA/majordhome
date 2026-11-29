// node --test scripts/documents/vecteurs-lots.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lotsDeTextes, lireUsage, lireVecteurs, coutVecteursUsd, TARIFS_VECTEURS } from '../../src/lib/documents/vecteursLots.js';

test('lotsDeTextes : 100 textes au plus par lot, ordre conservé', () => {
  const textes = Array.from({ length: 250 }, (_, i) => `t${i}`);
  const lots = lotsDeTextes(textes);
  assert.deepEqual(lots.map((l) => l.length), [100, 100, 50]);
  assert.deepEqual(lots.flat(), textes);
});

test('lotsDeTextes : plafond de caractères, un texte trop long seul dans son lot', () => {
  const lots = lotsDeTextes(['a'.repeat(60), 'b'.repeat(60), 'c'.repeat(500), 'd'], 100, 100);
  assert.deepEqual(lots.map((l) => l.map((t) => t[0])), [['a'], ['b'], ['c'], ['d']]);
  assert.deepEqual(lotsDeTextes(['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)], 100, 100).map((l) => l.length), [2, 1]);
  assert.deepEqual(lotsDeTextes([]), []);
  assert.deepEqual(lotsDeTextes(null), []);
});

test('lireUsage : jetons facturés par le service, 0 si absent', () => {
  assert.equal(lireUsage({ usage: { prompt_tokens: 12, total_tokens: 12 } }), 12);
  assert.equal(lireUsage({ usage: { total_tokens: 7 } }), 7);
  assert.equal(lireUsage({}), 0);
  assert.equal(lireUsage(null), 0);
  assert.equal(lireUsage({ usage: { prompt_tokens: -3 } }), 0);
});

test('lireVecteurs : un vecteur par texte, dans l’ordre de `index`, à la bonne dimension', () => {
  const rep = { data: [{ index: 1, embedding: [0, 1, 0] }, { index: 0, embedding: [1, 0, 0] }] };
  assert.deepEqual(lireVecteurs(rep, 2, 3), [[1, 0, 0], [0, 1, 0]]);
  // nombre, dimension ou valeur inattendus : null (jamais un vecteur faux enregistré)
  assert.equal(lireVecteurs(rep, 3, 3), null);
  assert.equal(lireVecteurs(rep, 2, 4), null);
  assert.equal(lireVecteurs({ data: [{ index: 0, embedding: [1, 'x', 0] }] }, 1, 3), null);
  assert.equal(lireVecteurs({ data: [{ index: 0, embedding: [1, 0, 0] }, { index: 0, embedding: [1, 0, 0] }] }, 2, 3), null);
  assert.equal(lireVecteurs(null, 1, 3), null);
});

test('coutVecteursUsd : tarif par million de jetons du modèle ; modèle inconnu → null', () => {
  assert.equal(TARIFS_VECTEURS['openai/text-embedding-3-small'], 0.02);
  assert.equal(coutVecteursUsd('openai/text-embedding-3-small', 1_000_000), 0.02);
  assert.equal(coutVecteursUsd('openai/text-embedding-3-small', 0), 0);
  assert.equal(coutVecteursUsd('inconnu/modele', 1000), null);
});
