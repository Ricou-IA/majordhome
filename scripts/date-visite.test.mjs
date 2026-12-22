// scripts/date-visite.test.mjs — node --test
// Date proposée par le certificat d'entretien et date de la visite enregistrée.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visitDateBornee } from '../src/lib/dateVisite.js';

const le22 = new Date(2026, 11, 22, 9, 15);

test('certificat rempli après coup : la date du rendez-vous, pas celle du jour', () => {
  assert.equal(visitDateBornee('2026-12-14', le22), '2026-12-14');
  assert.equal(visitDateBornee('2026-12-14T00:00:00+00:00', le22), '2026-12-14');
});

test('rendez-vous du jour : aujourd’hui, y compris juste après minuit', () => {
  assert.equal(visitDateBornee('2026-12-22', le22), '2026-12-22');
  assert.equal(visitDateBornee('2026-12-22', new Date(2026, 11, 22, 0, 10)), '2026-12-22');
});

test('rendez-vous à venir ou sans date : aujourd’hui', () => {
  assert.equal(visitDateBornee('2027-01-05', le22), '2026-12-22');
  assert.equal(visitDateBornee(null, le22), '2026-12-22');
  assert.equal(visitDateBornee('', le22), '2026-12-22');
});
