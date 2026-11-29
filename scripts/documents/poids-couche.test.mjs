// node --test scripts/documents/poids-couche.test.mjs
// Cas repris de Frontend-Baikal …/search/layer-weight.test.ts (Arpet, Sprint 1) : « projet » devient « client ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poidsCoucheCommune } from '../../src/lib/documents/poidsCouche.js';

const base = { clientId: '2ff1cd34-a2e8-4350-95c5-67c5fd64102e', termesNormatifs: [], poidsRegle: 0.5 };

test('question sur un client, sans norme → poids réglé', () => {
  assert.equal(poidsCoucheCommune({ ...base, question: 'quand a eu lieu le dernier entretien ?' }), 0.5);
});

test('norme détectée → poids 1', () => {
  assert.equal(poidsCoucheCommune({ ...base, termesNormatifs: ['dtu 24.1'], question: 'quel DTU pour le conduit ?' }), 1);
});

test('mention textuelle norme / NF / DTU / notice / fiche technique → poids 1', () => {
  assert.equal(poidsCoucheCommune({ ...base, question: 'que dit la norme NF DTU 24.1 ?' }), 1);
  assert.equal(poidsCoucheCommune({ ...base, question: 'que dit la notice sur le nettoyage ?' }), 1);
  assert.equal(poidsCoucheCommune({ ...base, question: 'puissance dans la fiche technique' }), 1);
});

test('hors client → poids 1', () => {
  assert.equal(poidsCoucheCommune({ ...base, clientId: null, question: 'vitre' }), 1);
  assert.equal(poidsCoucheCommune({ termesNormatifs: [], question: 'vitre' }), 1);
});

test('poids réglé borné entre 0,1 et 1 ; 0,5 par défaut', () => {
  assert.equal(poidsCoucheCommune({ ...base, poidsRegle: 0, question: 'vitre' }), 0.1);
  assert.equal(poidsCoucheCommune({ ...base, poidsRegle: 3, question: 'vitre' }), 1);
  assert.equal(poidsCoucheCommune({ clientId: 'c', termesNormatifs: [], question: 'vitre' }), 0.5);
  assert.equal(poidsCoucheCommune({ clientId: 'c', termesNormatifs: [], question: 'vitre', poidsRegle: NaN }), 0.5);
});
