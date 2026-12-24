// Tests du module pur src/lib/chantierPerimetre.js — `node --test scripts/chantier-perimetre.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commercialDuCompte, chantiersDuRole, estMonChantier } from '../src/lib/chantierPerimetre.js';

// Le compte et la fiche commerciale d'une même personne ont deux identifiants différents.
const COMPTE = 'compte-kevin';
const FICHE = 'fiche-kevin';
const commercials = [
  { id: 'fiche-arthur', profile_id: 'compte-arthur' },
  { id: FICHE, profile_id: COMPTE },
  { id: 'fiche-sans-compte', profile_id: null },
];

const mien = { id: 'c1', chantier_status: 'gagne', assigned_user_id: FICHE };
const autre = { id: 'c2', chantier_status: 'gagne', assigned_user_id: 'fiche-arthur' };
const personne = { id: 'c3', chantier_status: 'planification', assigned_user_id: null };
const tous = [mien, autre, personne];

test('commercialDuCompte : la fiche commerciale reliée au compte, sinon null', () => {
  assert.equal(commercialDuCompte(commercials, COMPTE), FICHE);
  assert.equal(commercialDuCompte(commercials, 'compte-inconnu'), null);
  assert.equal(commercialDuCompte(commercials, null), null);
  assert.equal(commercialDuCompte(undefined, COMPTE), null);
});

test('un commercial voit les chantiers affectés à sa fiche commerciale, pas ceux des autres', () => {
  const monCommercialId = commercialDuCompte(commercials, COMPTE);
  assert.deepEqual(chantiersDuRole(tous, { role: 'commercial', monCommercialId }), [mien]);
});

test('commercial sans fiche reliée : rien, jamais toute l’entreprise ni les chantiers sans commercial', () => {
  assert.deepEqual(chantiersDuRole(tous, { role: 'commercial', monCommercialId: null }), []);
});

test('un technicien voit les chantiers planifiés et réceptionnés', () => {
  const realise = { id: 'c4', chantier_status: 'realise', assigned_user_id: FICHE };
  assert.deepEqual(chantiersDuRole([...tous, realise], { role: 'technicien', monCommercialId: null }), [personne, realise]);
});

test('administrateur et responsable voient tout', () => {
  assert.deepEqual(chantiersDuRole(tous, { role: 'org_admin', monCommercialId: null }), tous);
  assert.deepEqual(chantiersDuRole(tous, { role: 'team_leader', monCommercialId: FICHE }), tous);
});

test('estMonChantier : un chantier sans commercial n’est à personne', () => {
  assert.equal(estMonChantier(mien, FICHE), true);
  assert.equal(estMonChantier(autre, FICHE), false);
  assert.equal(estMonChantier(personne, null), false);
  assert.equal(estMonChantier(null, FICHE), false);
});
