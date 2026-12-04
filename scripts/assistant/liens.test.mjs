// Tests des liens vers les fiches (src/lib/assistant/liens.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { COLONNES_LIENS, lienDeLigne, colonnesAffichees } from '../../src/lib/assistant/liens.js';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

test('lienDeLigne : client d’abord, puis projet, puis devis', () => {
  assert.equal(lienDeLigne({ client_id: U1, lead_id: U2 }), `/clients/${U1}`);
  assert.equal(lienDeLigne({ lead_id: U2, quote_id: U1 }), `/pipeline?tab=kanban&lead=${U2}`);
  assert.equal(lienDeLigne({ quote_id: U1, Nom: 'x' }), `/devis?devis=${U1}`);
  assert.equal(lienDeLigne({ client_id: null, lead_id: U2 }), `/pipeline?tab=kanban&lead=${U2}`, 'identifiant vide : le suivant');
});

test('lienDeLigne : pas de lien sans identifiant reconnu au format attendu', () => {
  assert.equal(lienDeLigne({ client_id: 'pas-un-uuid' }), null);
  assert.equal(lienDeLigne({ client_id: `${U1}?x=1` }), null);
  assert.equal(lienDeLigne({ client_id: 42 }), null);
  assert.equal(lienDeLigne({ equipment_id: U1 }), null, 'identifiant inconnu de la règle');
  assert.equal(lienDeLigne({}), null);
  assert.equal(lienDeLigne(null), null);
});

test('colonnesAffichees : les colonnes de lien ne sont pas montrées', () => {
  assert.deepEqual(colonnesAffichees(['Client', 'client_id', 'RDV']), ['Client', 'RDV']);
  assert.deepEqual(colonnesAffichees(['lead_id', 'quote_id']), []);
  assert.deepEqual(colonnesAffichees(undefined), []);
  assert.deepEqual(Object.keys(COLONNES_LIENS), ['client_id', 'lead_id', 'quote_id']);
});
