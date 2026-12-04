import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastillesEtatRdv } from '../src/lib/etatRdv.js';

const maintenant = new Date(2026, 11, 4, 10, 0);
const rdv = (extra = {}) => ({
  appointment_type: 'installation', status: 'scheduled', scheduled_date: '2026-12-10',
  created_at: new Date(2026, 11, 1).toISOString(), ...extra,
});

test('RDV annulé : date, motif, et « le client avait été prévenu »', () => {
  const p = pastillesEtatRdv(rdv({
    status: 'cancelled', cancelled_at: new Date(2026, 11, 3, 9).toISOString(),
    cancellation_reason: 'Météo — pluie', client_confirmed_at: new Date(2026, 11, 2).toISOString(),
  }), { maintenant, position: { rang: 1, total: 3 } });
  assert.deepEqual(p.map((x) => x.cle), ['annule', 'prevenu']);
  assert.equal(p[0].texte, 'Annulé le 3 déc. · Météo — pluie');
  assert.equal(p[0].ton, 'neutre');
});

test('RDV confirmé, multi-jours, pose provisoire', () => {
  const p = pastillesEtatRdv(rdv({ client_confirmed_at: new Date(2026, 10, 25).toISOString(), provisoire: true }), {
    maintenant, auteur: 'Paul', position: { rang: 2, total: 3 },
  });
  assert.deepEqual(p.map((x) => [x.cle, x.texte, x.ton]), [
    ['confirmation', 'Confirmé le 25 nov. par Paul', 'ok'],
    ['jour', 'J2/3', 'neutre'],
    ['provisoire', 'Pose provisoire', 'attente'],
  ]);
});

test('RDV à confirmer, jour unique sans pastille de rang', () => {
  const p = pastillesEtatRdv(rdv({ created_at: new Date(2026, 9, 1).toISOString() }), { maintenant, position: { rang: 1, total: 1 } });
  assert.deepEqual(p.map((x) => x.cle), ['confirmation']);
  assert.equal(p[0].ton, 'attente');
});

test('aucun ton hors de ceux de StatusPill, rien pour un RDV absent', () => {
  assert.deepEqual(pastillesEtatRdv(null), []);
  const tons = new Set(['neutre', 'info', 'ok', 'attente', 'alerte']);
  for (const x of pastillesEtatRdv(rdv(), { maintenant })) assert.ok(tons.has(x.ton));
});
