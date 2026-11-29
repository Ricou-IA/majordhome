// node --test scripts/documents/reglages.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODELE_VECTEURS_ACTIF, DECOUPAGE, RECHERCHE, TYPES_MUTUALISES, COUCHES, coucheDuDocument, MENTION_PARTAGE, mentionPartage } from '../../src/lib/documents/reglages.js';

test('réglages du cadrage (valeurs d’Arpet pour la recherche)', () => {
  assert.deepEqual({ ...MODELE_VECTEURS_ACTIF }, { cle: 'openai/text-embedding-3-small', fournisseur: 'openai', nom: 'text-embedding-3-small', dimension: 1536 });
  assert.deepEqual({ ...DECOUPAGE }, { cible_min: 1500, cible_max: 2000, minimum: 400, version: 1 });
  assert.deepEqual({ ...RECHERCHE }, { nombre: 8, reserve_facteur: 4, reserve_min: 8, seuil: 0.35, k_rrf: 60, bonus_intersection: 1.5, poids_commune: 0.5 });
  assert.deepEqual([...COUCHES], ['commune', 'entreprise', 'dossier', 'personnel']);
});

test('coucheDuDocument : la nature du document décide, pas qui l’envoie', () => {
  assert.deepEqual([...TYPES_MUTUALISES], ['notice', 'fiche_technique', 'procedure', 'vue_eclatee']);
  for (const t of TYPES_MUTUALISES) for (const s of ['appareil', 'modele', 'marque']) assert.equal(coucheDuDocument(t, s), 'commune');
  assert.equal(coucheDuDocument('autre', 'appareil'), 'dossier');
  assert.equal(coucheDuDocument('autre', 'modele'), 'entreprise');
  assert.equal(coucheDuDocument('autre', 'marque'), 'entreprise');
  assert.equal(coucheDuDocument('inconnu', 'appareil'), 'dossier');
  assert.equal(coucheDuDocument(null, null), 'entreprise');
});

test('mentionPartage : dite au dépôt pour un type mutualisé seulement', () => {
  for (const t of TYPES_MUTUALISES) assert.equal(mentionPartage(t), MENTION_PARTAGE);
  assert.equal(mentionPartage('autre'), null);
  assert.equal(mentionPartage(undefined), null);
  assert.match(MENTION_PARTAGE, /toutes les entreprises/);
  assert.match(MENTION_PARTAGE, /« Autre »/);
});
