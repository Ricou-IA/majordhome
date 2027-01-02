import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devisSuspensif, echecsEnCours, raisonLisible } from '../src/lib/prolongationDevis.js';

const echec = (id, termine_at, raison = 'http_404', quote_number = `N-${id}`) => ({ pennylane_quote_id: id, quote_number, raison, termine_at });

test('raison : chaque code de l’edge a sa phrase', () => {
  for (const code of ['montant_different', 'echeance_non_prise', 'reponse_illisible', 'http_401', 'http_403', 'http_404', 'http_422', 'http_500', 'http_503']) {
    assert.doesNotMatch(raisonLisible(code), /_/, code);
  }
  assert.equal(raisonLisible('http_422 : Quote cannot be updated'), 'Pennylane a refusé : Quote cannot be updated');
  assert.equal(raisonLisible('http_422'), 'Pennylane a refusé la modification');
  assert.equal(raisonLisible('http_404 : not found'), 'Le devis est introuvable dans Pennylane');
});

test('raison : inconnue ou vide, jamais masquée', () => {
  assert.equal(raisonLisible('autre_code'), 'autre_code');
  assert.equal(raisonLisible('un message libre'), 'un message libre');
  for (const vide of [null, undefined, '', '  ']) assert.equal(raisonLisible(vide), 'Raison inconnue');
});

test('échecs : un devis compte une fois, avec sa dernière raison, le plus récent d’abord', () => {
  const r = echecsEnCours([
    echec(1, '2027-01-02T08:00:00Z', 'http_500'), echec(1, '2027-01-03T08:05:00Z', 'http_404'), echec(2, '2027-01-03T09:00:00Z', 'http_422 : non'),
  ]);
  assert.deepEqual(r, [
    { id: '2', numero: 'N-2', phrase: 'Pennylane a refusé : non' },
    { id: '1', numero: 'N-1', phrase: 'Le devis est introuvable dans Pennylane' },
  ]);
});

test('échecs : un devis prolongé depuis disparaît, un devis prolongé avant reste', () => {
  const echecs = [echec(1, '2027-01-02T08:00:00Z'), echec(2, '2027-01-03T08:00:00Z')];
  const reussites = [
    { pennylane_quote_id: '1', termine_at: '2027-01-03T08:05:00+00:00' }, { pennylane_quote_id: 2, termine_at: '2027-01-01T08:00:00Z' },
  ];
  assert.deepEqual(echecsEnCours(echecs, reussites).map((e) => e.id), ['2']);
});

test('échecs : sans numéro, l’identifiant Pennylane ; listes vides', () => {
  assert.equal(echecsEnCours([echec(7, '2027-01-02T08:00:00Z', 'http_404', null)])[0].numero, 'n° 7');
  assert.deepEqual(echecsEnCours(), []);
});

test('suspension : 24 heures après un montant différent, pas plus', () => {
  const e = [echec(1, '2027-01-02T08:00:00Z', 'montant_different')];
  assert.equal(devisSuspensif(e, new Date('2027-01-03T07:59:00Z')), 'N-1');
  assert.equal(devisSuspensif(e, new Date('2027-01-03T08:00:00Z')), null);
  assert.equal(devisSuspensif([echec(1, '2027-01-02T08:00:00Z')], new Date('2027-01-02T09:00:00Z')), null);
  assert.equal(devisSuspensif(), null);
});
