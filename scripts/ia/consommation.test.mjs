// scripts/ia/consommation.test.mjs — lecture du journal des usages IA (src/lib/ia/consommation.js)
// node --test scripts/ia/consommation.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regrouper, bilanDuMois, derniersAppels, NOM_ANCIEN_MEMBRE } from '../../src/lib/ia/consommation.js';

const l = (o) => ({ id: Math.random().toString(36), usage: 'question_notice', statut: 'reglee', credits_reels: 3, user_id: 'u1', user_name: 'Alice', ...o });

test('deux lignes réglées d’un même usage s’additionnent', () => {
  const r = regrouper([l({ credits_reels: 3 }), l({ credits_reels: 4 })]);
  assert.deepEqual(r.parUsage, [{ usage: 'question_notice', libelle: 'Question à la notice', credits: 7, appels: 2 }]);
  assert.equal(r.total, 7);
});

test('une ligne annulée ou réservée ne compte pas dans le total, l’annulée est comptée à part', () => {
  const r = regrouper([l({ credits_reels: 3 }), l({ statut: 'annulee', credits_reels: null }), l({ statut: 'reservee', credits_reels: null, credits_reserves: 120 })]);
  assert.equal(r.total, 3);
  assert.equal(r.annulees, 1);
  assert.equal(r.parUsage[0].appels, 1);
});

test('un usage inconnu garde sa clé comme libellé', () => {
  const r = regrouper([l({ usage: 'nouveau_usage', credits_reels: 2 })]);
  assert.equal(r.parUsage[0].libelle, 'nouveau_usage');
});

test('par personne : nom de la ligne, « Ancien membre » si inconnu, classé par crédits décroissants', () => {
  const r = regrouper([
    l({ user_id: 'u1', user_name: 'Alice', credits_reels: 2 }),
    l({ user_id: 'u2', user_name: null, credits_reels: 9 }),
    l({ user_id: null, user_name: null, credits_reels: 1 }),
  ]);
  assert.deepEqual(r.parPersonne.map((p) => [p.userId, p.nom, p.credits]), [['u2', NOM_ANCIEN_MEMBRE, 9], ['u1', 'Alice', 2], [null, NOM_ANCIEN_MEMBRE, 1]]);
});

test('crédits réels absents ou invalides valent 0, jamais NaN', () => {
  assert.equal(regrouper([l({ credits_reels: null }), l({ credits_reels: 'x' })]).total, 0);
});

test('liste vide : tout à zéro', () => {
  assert.deepEqual(regrouper([]), { parUsage: [], parPersonne: [], total: 0, appels: 0, annulees: 0 });
});

test('bilanDuMois : dotation du palier moins les crédits réglés ; réservations ignorées', () => {
  const b = bilanDuMois([l({ credits_reels: 100 }), l({ statut: 'reservee', credits_reels: null, credits_reserves: 200 })], 'simple');
  assert.deepEqual(b, { palier: 'simple', dotation: 300, consomme: 100, restant: 200, part: 100 / 300 });
  assert.equal(bilanDuMois([l({ credits_reels: 9000 })], 'ia').restant, 0);
  assert.equal(bilanDuMois([], 'ia').restant, 5000);
});

test('derniersAppels : n premières lignes, toutes statuts confondus, ordre conservé', () => {
  const lignes = Array.from({ length: 60 }, (_, i) => l({ id: String(i) }));
  assert.equal(derniersAppels(lignes).length, 50);
  assert.equal(derniersAppels(lignes)[0].id, '0');
  assert.equal(derniersAppels(lignes, 5).length, 5);
});
