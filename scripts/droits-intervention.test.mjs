// Tests du module pur src/lib/droitsIntervention.js — mêmes règles que interventions_garde_droits (20270109_2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { porteeParDefaut, appDefault } from '../src/lib/permissionsRegistry.js';
import { lireDroits, peutModifierCarte, peutPasserEn, peutRendreCompte } from '../src/lib/droitsIntervention.js';

const droits = (role) => lireDroits((r, a) => appDefault(role, r, a), (r, a) => porteeParDefaut(role, r, a));
const sav = (statut, plus = {}) => ({ intervention_type: 'sav', workflow_status: statut, ...plus });
const entretien = (statut) => ({ intervention_type: 'entretien', workflow_status: statut });

test('technicien : tout sur un entretien, clôture et compte rendu sur un SAV', () => {
  const d = droits('technicien');
  assert.equal(peutModifierCarte(entretien('planifie'), d), true);
  assert.equal(peutModifierCarte(sav('planifie'), d), false);
  assert.equal(peutModifierCarte(sav('planifie', { includes_entretien: true }), d), true);
  assert.equal(peutRendreCompte(sav('planifie'), d), true);
  assert.equal(peutPasserEn(sav('demande'), 'realise', d), true);
  assert.equal(peutPasserEn(sav('planifie'), 'realise', d), true);
  assert.equal(peutPasserEn(sav('demande'), 'planifie', d), false);
  assert.equal(peutPasserEn(sav('realise'), 'facture', d), true); // « Encaissé », geste relevé dans le journal
});

test('commercial sans droit sur le SAV : il planifie et fait le devis, rien d’autre', () => {
  const d = droits('commercial');
  assert.equal(peutRendreCompte(sav('demande'), d), false);
  assert.equal(peutPasserEn(sav('demande'), 'planifie', d), true);
  assert.equal(peutPasserEn(sav('demande'), 'devis_envoye', d), true);
  assert.equal(peutPasserEn(sav('planifie'), 'devis_envoye', d), false);
  assert.equal(peutPasserEn(sav('demande'), 'realise', d), false);
  assert.equal(peutPasserEn(entretien('planifie'), 'realise', d), false);
  assert.equal(peutPasserEn(entretien('planifie'), 'a_planifier', d), true);
});

test('responsable et administrateur : tout ; sans aucun droit : rien', () => {
  for (const role of ['team_leader', 'org_admin']) for (const s of ['demande', 'realise', 'facture']) assert.equal(peutPasserEn(sav('planifie'), s, droits(role)), true);
  const rien = lireDroits(() => false, () => 'aucun');
  for (const s of ['planifie', 'realise', 'facture', 'devis_envoye']) assert.equal(peutPasserEn(sav('realise'), s, rien), false);
  assert.equal(peutPasserEn(null, 'realise', droits('org_admin')), false);
});
