// Tests des notes de la base (src/lib/assistant/notesBase.js) : courtes, sans donnée de personne.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTES_BASE } from '../../src/lib/assistant/notesBase.js';

test('huit notes au moins, une phrase chacune', () => {
  assert.ok(Array.isArray(NOTES_BASE) && NOTES_BASE.length >= 8);
  for (const n of NOTES_BASE) {
    assert.equal(typeof n, 'string');
    assert.ok(n.trim().length > 20 && n.length <= 400, n);
    assert.ok(n.trim().endsWith('.'), n);
  }
});

test('aucune adresse e-mail, aucun téléphone, aucun identifiant d’entreprise recopié', () => {
  for (const n of NOTES_BASE) {
    assert.ok(!n.includes('@'), n);
    assert.ok(!/0[1-9]([ .]?\d{2}){4}/.test(n), n);
    assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(n), n);
  }
});

test('les notes couvrent les pièges connus', () => {
  const tout = NOTES_BASE.join('\n');
  for (const mot of ['majordhome_kanban_cards', 'project_id', 'contract_equipments', 'appointment_technicians',
    'assigned_commercial_id', 'TTC', 'client_id', 'commande_recue', 'won_date', 'rdv_planifie']) {
    assert.ok(tout.includes(mot), `note manquante : ${mot}`);
  }
});
