// node --test scripts/documents/reglages.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODELE_VECTEURS_ACTIF, DECOUPAGE, RECHERCHE, TYPES_MUTUALISES, COUCHES, coucheDuDocument, MENTION_PARTAGE, mentionPartage, mentionPartageAuDepot } from '../../src/lib/documents/reglages.js';

test('réglages du cadrage (valeurs d’Arpet pour la recherche)', () => {
  assert.deepEqual({ ...MODELE_VECTEURS_ACTIF }, { cle: 'openai/text-embedding-3-small', fournisseur: 'openai', nom: 'text-embedding-3-small', dimension: 1536 });
  assert.deepEqual({ ...DECOUPAGE }, { cible_min: 1500, cible_max: 2000, minimum: 400, version: 4 }); // 2 : bruit structurel retiré (2026-12-07) ; 3 : mentions de source, sommaire → chemin, références (2026-12-08) ; 4 : pages françaises seulement (2026-12-20)
  assert.deepEqual({ ...RECHERCHE }, { nombre: 8, reserve_facteur: 4, reserve_min: 8, seuil: 0.35, k_rrf: 60, bonus_intersection: 1.5, poids_commune: 0.5 });
  assert.deepEqual([...COUCHES], ['commune', 'entreprise', 'dossier', 'personnel']);
});

test('coucheDuDocument : « ce client seulement » l’emporte, sinon la nature du document décide', () => {
  assert.deepEqual([...TYPES_MUTUALISES], ['notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin']);
  for (const t of TYPES_MUTUALISES) for (const s of ['modele', 'marque']) assert.equal(coucheDuDocument(t, s), 'commune');
  // recette 2026-12-01, R403 : un document déposé pour UN appareil ne rejoint jamais la couche commune, quel que soit son type
  for (const t of [...TYPES_MUTUALISES, 'autre', 'inconnu', null]) assert.equal(coucheDuDocument(t, 'appareil'), 'dossier');
  // portée absente (ancienne ligne) = « modèle », l'ancien comportement
  assert.equal(coucheDuDocument('notice', undefined), 'commune');
  assert.equal(coucheDuDocument('autre', 'appareil'), 'dossier');
  assert.equal(coucheDuDocument('autre', 'modele'), 'entreprise');
  assert.equal(coucheDuDocument('autre', 'marque'), 'entreprise');
  assert.equal(coucheDuDocument('inconnu', 'appareil'), 'dossier');
  assert.equal(coucheDuDocument(null, null), 'entreprise');
});

test('mentionPartage : dite seulement quand le contenu part en couche commune', () => {
  for (const t of TYPES_MUTUALISES) for (const s of ['modele', 'marque']) assert.equal(mentionPartage(t, s), MENTION_PARTAGE);
  for (const t of [...TYPES_MUTUALISES, 'autre']) assert.equal(mentionPartage(t, 'appareil'), null);
  assert.equal(mentionPartage('autre', 'modele'), null);
  assert.equal(mentionPartage(undefined, 'marque'), null);
  assert.match(MENTION_PARTAGE, /toutes les entreprises/);
  assert.match(MENTION_PARTAGE, /« Cet appareil »/);
});

test('au dépôt, la mention de partage ne dépend que de la portée', () => {
  assert.equal(mentionPartageAuDepot('appareil'), null);
  assert.equal(mentionPartageAuDepot('modele'), "S'il s'agit d'un document de produit, son contenu sera consultable par toutes les entreprises.");
  assert.equal(mentionPartageAuDepot('marque'), mentionPartageAuDepot('modele'));
  assert.equal(mentionPartageAuDepot(undefined), null);
});
test('un document à classer ne part jamais en couche commune', () => {
  assert.equal(coucheDuDocument('a_classer', 'modele'), 'entreprise');
  assert.equal(mentionPartage('a_classer', 'marque'), null);
});
