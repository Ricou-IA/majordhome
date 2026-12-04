// Tests des codes de l'assistant (src/lib/assistant/codes.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CODES_ASSISTANT, messageAssistant } from '../../src/lib/assistant/codes.js';

test('chaque code a une phrase courte qui finit par un point', () => {
  const cles = Object.keys(CODES_ASSISTANT);
  for (const attendu of ['question_requise', 'question_trop_longue', 'non_autorise', 'module_ferme', 'plusieurs_organisations', 'compte_non_admis',
    'credits_epuises', 'ia_indisponible', 'reponse_illisible', 'requete_refusee', 'requete_en_erreur', 'delai_depasse',
    'question_inconnue', 'service_injoignable']) {
    assert.ok(cles.includes(attendu), `code ${attendu} absent`);
  }
  for (const [code, phrase] of Object.entries(CODES_ASSISTANT)) {
    assert.equal(typeof phrase, 'string', code);
    assert.ok(phrase.trim().length > 0, code);
    assert.ok(phrase.endsWith('.'), `${code} : « ${phrase} »`);
    assert.ok(phrase.length <= 110, `${code} trop long`);
  }
  assert.ok(Object.isFrozen(CODES_ASSISTANT));
});

test('messageAssistant : phrase du code, repli pour un code inconnu ou absent', () => {
  assert.equal(messageAssistant('question_requise'), 'Écrivez une question.');
  assert.equal(messageAssistant('question_trop_longue'), 'La question dépasse 500 caractères.');
  assert.equal(messageAssistant('code_inconnu'), 'L’assistant est indisponible pour le moment.');
  assert.equal(messageAssistant(undefined), 'L’assistant est indisponible pour le moment.');
  assert.equal(messageAssistant('toString'), 'L’assistant est indisponible pour le moment.');
});
