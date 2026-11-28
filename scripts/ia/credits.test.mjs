// scripts/ia/credits.test.mjs — règles des crédits IA (src/lib/ia/credits.js)
// node --test scripts/ia/credits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VALEUR_CREDIT_USD, DOTATIONS, DUREE_RESERVATION_MIN, USAGES, TARIFS_MODELES,
  palierDe, creditsDepuisCout, coutUsd, moisParis, soldeAffiche,
} from '../../src/lib/ia/credits.js';

test('constantes', () => {
  assert.equal(VALEUR_CREDIT_USD, 0.01);
  assert.deepEqual({ ...DOTATIONS }, { simple: 300, ia: 5000 });
  assert.equal(DUREE_RESERVATION_MIN, 15);
  assert.equal(USAGES.question_notice.estimation, 3);
  assert.equal(USAGES.recherche_web.modele, null);
});

test('creditsDepuisCout arrondit au crédit supérieur, jamais négatif', () => {
  assert.equal(creditsDepuisCout(0.0249), 3);
  assert.equal(creditsDepuisCout(0.03), 3);
  assert.equal(creditsDepuisCout(0), 0);
  assert.equal(creditsDepuisCout(-1), 0);
  assert.equal(creditsDepuisCout(NaN), 0);
});

test('palierDe suit le module ia', () => {
  assert.equal(palierDe({}), 'simple');
  assert.equal(palierDe(null), 'simple');
  assert.equal(palierDe({ modules: { ia: true } }), 'ia');
});

test('moisParis : bornes du mois civil à Paris', () => {
  const avril = moisParis(new Date('2026-03-31T22:30:00Z'));
  assert.equal(avril.debut, '2026-03-31T22:00:00.000Z');
  assert.equal(avril.fin, '2026-04-30T22:00:00.000Z');
  assert.equal(moisParis(new Date('2026-11-28T12:00:00Z')).debut, '2026-10-31T23:00:00.000Z');
  assert.equal(moisParis(new Date('2026-11-28T12:00:00Z')).fin, '2026-11-30T23:00:00.000Z');
});

test('coutUsd', () => {
  assert.equal(coutUsd('inconnu', { input_tokens: 1, output_tokens: 1 }), null);
  // 1 M > 100 K : palier haut de Haiku
  assert.ok(Math.abs(coutUsd('claude-haiku-5-5', { input_tokens: 1_000_000, output_tokens: 0 }) - 0.5) < 1e-9);
  // 20 000 entrée + 1 000 sortie + 5 000 cache lu : palier bas
  const c = coutUsd('claude-haiku-5-5', { input_tokens: 20000, output_tokens: 1000, cache_read_input_tokens: 5000 });
  assert.ok(Math.abs(c - 0.00255) < 1e-9, String(c));
  assert.ok(Math.abs(coutUsd('claude-sonnet-5-5', { input_tokens: 0, output_tokens: 1_000_000 }) - 10) < 1e-9);
});

test('chaque usage à modèle a son tarif', () => {
  for (const [cle, u] of Object.entries(USAGES)) {
    if (u.modele !== null) assert.ok(TARIFS_MODELES[u.modele], cle);
  }
});

test('soldeAffiche', () => {
  assert.equal(soldeAffiche(300, 320).restant, 0);
  assert.equal(soldeAffiche(300, 150).part, 0.5);
  assert.equal(soldeAffiche(300, 0).part, 0);
  assert.equal(soldeAffiche(0, 10).part, 1);
});
