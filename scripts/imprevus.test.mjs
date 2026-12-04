import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MOTIFS_IMPREVU, libelleMotif, validerImprevu, texteAnnulation, avertissementConfirmation, ligneImprevu,
  effetAnnulation, messageJoursSuivants, conflitsAuRetablissement,
} from '../src/lib/imprevus.js';

const maintenant = new Date(2026, 11, 4, 10, 0); // 4 déc. 2026, heure locale

test('chaque motif de la liste est valide sans commentaire, sauf « Autre »', () => {
  for (const { value } of MOTIFS_IMPREVU) {
    const r = validerImprevu({ motif: value, commentaire: '' });
    assert.equal(r.ok, value !== 'autre', value);
  }
});

test('les clés sont celles de la contrainte en base (migration 20261204_1)', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261204_1_rdv_imprevus.sql', import.meta.url), 'utf8');
  for (const { value } of MOTIFS_IMPREVU) assert.ok(sql.includes(`'${value}'`), value);
});

test('motif absent ou inconnu refusé', () => {
  assert.equal(validerImprevu({}).ok, false);
  assert.equal(validerImprevu({ motif: 'greve' }).ok, false);
});

test('« Autre » exige un commentaire de 3 caractères au moins', () => {
  assert.equal(validerImprevu({ motif: 'autre', commentaire: ' ab ' }).ok, false);
  assert.equal(validerImprevu({ motif: 'autre', commentaire: 'gel' }).ok, true);
});

test('commentaire trop long refusé', () => {
  assert.equal(validerImprevu({ motif: 'meteo', commentaire: 'x'.repeat(1001) }).ok, false);
});

test('texteAnnulation : libellé, avec ou sans commentaire', () => {
  assert.equal(texteAnnulation({ motif: 'meteo', commentaire: ' pluie forte ' }), 'Météo — pluie forte');
  assert.equal(texteAnnulation({ motif: 'client_absent' }), 'Client absent');
  assert.equal(libelleMotif('inconnu'), '');
});

const rdv = (extra = {}) => ({
  id: 'r1', org_id: 'o1', appointment_type: 'maintenance', status: 'scheduled',
  scheduled_date: '2026-12-10', scheduled_start: '08:30:00', scheduled_end: '10:00:00',
  created_at: new Date(2026, 11, 1).toISOString(), ...extra,
});

test('avertissement : RDV confirmé, avant annulation et avant décalage', () => {
  const confirme = rdv({ client_confirmed_at: new Date(2026, 11, 2).toISOString() });
  assert.match(avertissementConfirmation(confirme, 'annulation', maintenant), /prévenu/);
  assert.match(avertissementConfirmation(confirme, 'decalage', maintenant), /reconfirmez/);
});

test('avertissement : rien pour un RDV non confirmé', () => {
  assert.equal(avertissementConfirmation(rdv(), 'annulation', maintenant), null);
  assert.equal(avertissementConfirmation(rdv(), 'decalage', maintenant), null);
  assert.equal(avertissementConfirmation(null, 'annulation', maintenant), null);
});

test('ligneImprevu : ancien et nouveau créneau, heures courtes', () => {
  const l = ligneImprevu({
    kind: 'decalage', rdv: rdv({ client_confirmed_at: 'x' }), motif: 'panne', commentaire: '  ',
    nouveau: { date: '2026-12-12', startTime: '09:00', endTime: '11:00' },
  });
  assert.deepEqual(l, {
    org_id: 'o1', appointment_id: 'r1', kind: 'decalage', motif: 'panne', commentaire: null,
    ancien_date: '2026-12-10', ancien_debut: '08:30', ancien_fin: '10:00',
    nouveau_date: '2026-12-12', nouveau_debut: '09:00', nouveau_fin: '11:00',
    client_etait_confirme: true,
  });
  const a = ligneImprevu({ kind: 'annulation', rdv: rdv(), motif: 'meteo', nouveau: { date: 'x' } });
  assert.equal(a.nouveau_date, null);
  assert.equal(a.client_etait_confirme, false);
});

test('module pur : aucune dépendance React ni Supabase', () => {
  const src = readFileSync(new URL('../src/lib/imprevus.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from ['"](react|@supabase|@\/|@lib|@services)/);
});

test('effetAnnulation : seulement le dernier jour actif d’un chantier', () => {
  assert.equal(effetAnnulation({ estPose: true, position: { total: 1 } }), 'Ce chantier repassera à planifier.');
  assert.equal(effetAnnulation({ estPose: true, position: { total: 2 } }), null);
  assert.equal(effetAnnulation({ estPose: false, position: { total: 1 } }), null);
  assert.equal(effetAnnulation({ estPose: true, position: null }), null);
});

test('messageJoursSuivants : singulier, pluriel, rien', () => {
  assert.equal(messageJoursSuivants([]), null);
  assert.match(messageJoursSuivants([{ rang: 2 }]), /Le jour suivant \(J2\)/);
  assert.match(messageJoursSuivants([{ rang: 2 }, { rang: 3 }]), /Les jours suivants \(J2, J3\)/);
});

test('conflitsAuRetablissement : un RDV actif de la même personne au même moment', () => {
  const annule = rdv({ status: 'cancelled', technician_ids: ['t1'] });
  const occupe = { id: 'x', status: 'scheduled', scheduled_date: '2026-12-10', scheduled_start: '09:00:00', scheduled_end: '11:00:00', technician_ids: ['t1'] };
  const ailleurs = { ...occupe, id: 'y', technician_ids: ['t2'] };
  const annuleAussi = { ...occupe, id: 'z', status: 'cancelled' };
  assert.deepEqual(conflitsAuRetablissement(annule, [annule, occupe, ailleurs, annuleAussi]).map((a) => a.id), ['x']);
  assert.deepEqual(conflitsAuRetablissement(annule, [{ ...occupe, scheduled_start: '10:00:00' }]), []);
  assert.deepEqual(conflitsAuRetablissement({ ...annule, scheduled_end: null, duration_minutes: 120 }, [{ ...occupe, scheduled_start: '10:00:00' }]).length, 1);
});
