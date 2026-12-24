// Tests du module pur src/lib/devisAuGain.js — `node --test scripts/devis-au-gain.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changementsAcceptation, devisAcceptables, devisAcceptes, gesteAuGain, phraseDevisAcceptes } from '../src/lib/devisAuGain.js';

const devis = (id, status, plus = {}) => ({ id, status, quote_number: `DEV-${id}`, total_ht: 100, created_at: '2026-12-01', sent_at: null, intervention_id: null, ...plus });

test('un seul devis, même resté en brouillon : accepté sans rien demander (SCI MAMITA)', () => {
  const r = gesteAuGain([devis('115', 'brouillon', { total_ht: '5352.57' })]);
  assert.equal(r.geste, 'direct');
  assert.deepEqual(r.devis.map((d) => d.id), ['115']);
});

test('plusieurs devis possibles : on demande lequel', () => {
  const r = gesteAuGain([devis('1', 'brouillon'), devis('2', 'envoye')]);
  assert.equal(r.geste, 'demander');
  assert.deepEqual(r.devis.map((d) => d.id), ['2', '1']);
});

test('un devis déjà accepté : rien à demander, les autres ne sont pas repris', () => {
  const r = gesteAuGain([devis('1', 'envoye'), devis('2', 'accepte'), devis('3', 'brouillon')]);
  assert.equal(r.geste, 'direct');
  assert.deepEqual(r.devis.map((d) => d.id), ['2']);
});

test('sans devis possible : le lead passe comme avant', () => {
  assert.equal(gesteAuGain([]).geste, 'aucun');
  assert.equal(gesteAuGain(undefined).geste, 'aucun');
  assert.equal(gesteAuGain([devis('1', 'refuse'), devis('2', 'expire')]).geste, 'aucun');
});

test('un devis de SAV ne se propose jamais au gain du lead', () => {
  const sav = devis('9', 'accepte', { intervention_id: 'sav-1' });
  assert.equal(gesteAuGain([sav]).geste, 'aucun');
  assert.deepEqual(devisAcceptes([sav]), []);
  assert.deepEqual(changementsAcceptation([sav], []).retirer, []);
});

test('ordre proposé : accepté, envoyé, brouillon, puis le plus récent', () => {
  const liste = [
    devis('1', 'brouillon', { created_at: '2026-12-20' }), devis('2', 'envoye', { created_at: '2026-12-01' }),
    devis('3', 'envoye', { created_at: '2026-12-10' }), devis('4', 'accepte', { created_at: '2026-11-01' }),
  ];
  assert.deepEqual(devisAcceptables(liste).map((d) => d.id), ['4', '3', '2', '1']);
  assert.equal(liste[0].id, '1', 'la liste reçue n’est pas réordonnée');
});

test('changements : accepte les nouveaux, laisse les déjà acceptés, additionne au centime', () => {
  const quotes = [devis('1', 'accepte', { total_ht: '0.10' }), devis('2', 'envoye', { total_ht: '0.20' }), devis('3', 'brouillon')];
  assert.deepEqual(changementsAcceptation(quotes, ['1', '2']), { accepter: ['2'], retirer: [], montantHt: 0.3, numeros: ['DEV-1', 'DEV-2'] });
});

test('changements : le devis retiré reprend son statut d’avant', () => {
  const quotes = [devis('1', 'accepte', { sent_at: '2026-12-02' }), devis('2', 'accepte'), devis('3', 'envoye')];
  const r = changementsAcceptation(quotes, ['3']);
  assert.deepEqual(r.accepter, ['3']);
  assert.deepEqual(r.retirer, [{ id: '1', status: 'envoye' }, { id: '2', status: 'brouillon' }]);
  assert.equal(changementsAcceptation(quotes, []).montantHt, 0);
});

test('changements : un identifiant étranger au lead est ignoré', () => {
  assert.deepEqual(changementsAcceptation([devis('1', 'envoye')], ['autre']), { accepter: [], retirer: [], montantHt: 0, numeros: [] });
});

test('phrase des devis acceptés', () => {
  assert.equal(phraseDevisAcceptes([]), '');
  assert.equal(phraseDevisAcceptes(['A']), 'devis A accepté');
  assert.equal(phraseDevisAcceptes(['A', 'B', 'C']), 'devis A, B et C acceptés');
});
