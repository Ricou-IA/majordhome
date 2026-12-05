// scripts/ia/credits.test.mjs — règles des crédits IA (src/lib/ia/credits.js)
// node --test scripts/ia/credits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VALEUR_CREDIT_USD, DOTATIONS, DUREE_RESERVATION_MIN, USAGES, TARIFS_MODELES,
  palierDe, creditsDepuisCout, coutUsd, moisParis,
} from '../../src/lib/ia/credits.js';

test('constantes', () => {
  assert.equal(VALEUR_CREDIT_USD, 0.01);
  assert.deepEqual({ ...DOTATIONS }, { simple: 300, ia: 5000 });
  assert.equal(DUREE_RESERVATION_MIN, 15);
  assert.equal(USAGES.question_notice.estimation, 3);
  assert.equal(USAGES.recherche_web.modele, 'claude-opus-4-8');
  assert.equal(USAGES.recherche_web.estimation, 120);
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

test('classement d’un document : Haiku, payé par la plateforme (aucune réserve)', () => {
  assert.equal(USAGES.classement_document.modele, 'claude-haiku-5-5');
  assert.equal(USAGES.classement_document.estimation, 0);
});

test('identification d’un document : Haiku, payé par la plateforme (aucune réserve)', () => {
  assert.equal(USAGES.identification_document.modele, 'claude-haiku-5-5');
  assert.equal(USAGES.identification_document.estimation, 0);
});

test('chaque usage à modèle a son tarif', () => {
  for (const [cle, u] of Object.entries(USAGES)) {
    if (u.modele !== null) assert.ok(TARIFS_MODELES[u.modele], cle);
  }
});

test('claude-opus-4-8 : coût d’une recherche de pièce (jetons rangés par le relais)', () => {
  assert.deepEqual({ ...TARIFS_MODELES['claude-opus-4-8'] }, { entree: 5, sortie: 25, cacheEcriture: 6.25, cacheLecture: 0.5 });
  const cout = coutUsd('claude-opus-4-8', { input_tokens: 99017, output_tokens: 3360, total_tokens: 102377 });
  assert.ok(Math.abs(cout - 0.579085) < 1e-9);
  assert.equal(creditsDepuisCout(cout), 58);
  // les trois dernières recherches de la prod tiennent dans la réserve de 120 crédits
  for (const [e, o] of [[99017, 3360], [101558, 2968], [152653, 3735]]) {
    assert.ok(creditsDepuisCout(coutUsd(USAGES.recherche_web.modele, { input_tokens: e, output_tokens: o })) <= USAGES.recherche_web.estimation);
  }
  assert.equal(coutUsd('claude-opus-9', { input_tokens: 1 }), null);
});

test('question à la base : usage du registre, modèle au tarif connu, prix mesuré par le banc du 2026-12-04', () => {
  assert.ok(USAGES.question_base, 'usage question_base absent');
  assert.ok(TARIFS_MODELES[USAGES.question_base.modele]);
  // Question isolée (cache froid) avec Sonnet 5.5 : 0,1315 $ puis 0,1293 $, soit 14 puis 13 crédits ; on affiche le plus haut.
  assert.equal(USAGES.question_base.estimation, 14);
});

test('usage question_documents', () => {
  assert.equal(USAGES.question_documents.modele, 'claude-haiku-5-5');
  assert.ok(Object.hasOwn(TARIFS_MODELES, USAGES.question_documents.modele));
  assert.ok(Number.isInteger(USAGES.question_documents.estimation) && USAGES.question_documents.estimation >= 1);
  assert.equal(USAGES.question_documents.estimation, 1); // banc du 2026-12-04 : Haiku 5.5, question isolée < 0,01 $
});
