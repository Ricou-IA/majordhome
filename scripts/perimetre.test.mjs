// Tests du module pur src/lib/perimetre.js — `node --test scripts/perimetre.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devisEstLeMien,
  PERSONNE, leadEstLeMien, chantierEstLeMien, interventionEstLaMienne, peutSur, filtrerParPortee,
  chantiersVisibles, phrasePortee,
} from '../src/lib/perimetre.js';

// Le compte et la fiche commerciale d'une même personne ont deux identifiants différents.
const FICHE = 'fiche-kevin';
const moi = { userId: 'compte-kevin', fiches: [FICHE], interventions: ['i-planning'], chantiers: ['c-planning'] };

const mien = { id: 'c1', chantier_status: 'gagne', assigned_user_id: FICHE };
const autre = { id: 'c2', chantier_status: 'gagne', assigned_user_id: 'fiche-arthur' };
const personne = { id: 'c3', chantier_status: 'planification', assigned_user_id: null };
const auPlanning = { id: 'c-planning', chantier_status: 'realise', assigned_user_id: 'fiche-arthur' };
const tous = [mien, autre, personne, auPlanning];

test('un lead est le mien par ma fiche commerciale, jamais par l’id de mon compte', () => {
  assert.equal(leadEstLeMien({ assigned_user_id: FICHE }, moi), true);
  assert.equal(leadEstLeMien({ assigned_user_id: 'compte-kevin' }, moi), false);
  assert.equal(leadEstLeMien({ assigned_user_id: 'fiche-arthur' }, moi), false);
  assert.equal(leadEstLeMien({ assigned_user_id: null }, moi), false);
  assert.equal(leadEstLeMien(null, moi), false);
  assert.equal(leadEstLeMien({ assigned_user_id: FICHE }), false);
});

test('plusieurs fiches (une ancienne, désactivée) : les leads passés restent les miens', () => {
  assert.equal(leadEstLeMien({ assigned_user_id: 'ancienne' }, { ...moi, fiches: [FICHE, 'ancienne'] }), true);
});

test('un chantier est le mien par son lead ou par le planning', () => {
  assert.equal(chantierEstLeMien(mien, moi), true);
  assert.equal(chantierEstLeMien(auPlanning, moi), true);
  assert.equal(chantierEstLeMien(autre, moi), false);
  assert.equal(chantierEstLeMien(personne, moi), false);
  assert.equal(chantierEstLeMien(null, moi), false);
});

test('une intervention est la mienne si je l’ai créée ou si j’y suis au planning', () => {
  assert.equal(interventionEstLaMienne({ id: 'x', created_by: 'compte-kevin' }, moi), true);
  assert.equal(interventionEstLaMienne({ id: 'i-planning', created_by: 'autre' }, moi), true);
  assert.equal(interventionEstLaMienne({ id: 'x', created_by: 'autre' }, moi), false);
  // créateur inconnu et utilisateur inconnu ne se confondent pas
  assert.equal(interventionEstLaMienne({ id: 'x', created_by: null }, PERSONNE), false);
});

test('peutSur : tous, les siens, aucun', () => {
  assert.equal(peutSur('tous', false), true);
  assert.equal(peutSur('siens', true), true);
  assert.equal(peutSur('siens', false), false);
  assert.equal(peutSur('siens', undefined), false);
  assert.equal(peutSur('aucun', true), false);
  assert.equal(peutSur(undefined, true), false);
});

test('filtrerParPortee : aucun ⇒ rien, jamais toute l’entreprise', () => {
  const estLeMien = (c) => chantierEstLeMien(c, moi);
  assert.deepEqual(filtrerParPortee(tous, 'tous', estLeMien), tous);
  assert.deepEqual(filtrerParPortee(tous, 'siens', estLeMien), [mien, auPlanning]);
  assert.deepEqual(filtrerParPortee(tous, 'aucun', estLeMien), []);
  assert.deepEqual(filtrerParPortee(tous, undefined, estLeMien), []);
});

test('commercial sans fiche : rien, ni toute l’entreprise ni les chantiers sans commercial', () => {
  assert.deepEqual(chantiersVisibles(tous, { portee: 'siens', moi: { ...PERSONNE, userId: 'x' } }), []);
});

test('technicien : tous les chantiers, aux étapes Planifié et Réceptionné seulement', () => {
  assert.deepEqual(chantiersVisibles(tous, { portee: 'tous', moi: PERSONNE, poseesSeulement: true }), [personne, auPlanning]);
});

test('un écran réduit le dit, un écran complet ne dit rien', () => {
  assert.equal(phrasePortee('leads', { portee: 'tous', moi }), null);
  assert.equal(phrasePortee('leads', { portee: 'aucun', moi }), null);
  assert.match(phrasePortee('leads', { portee: 'siens', moi }), /vous sont attribués/);
  assert.match(phrasePortee('leads', { portee: 'siens', moi: PERSONNE }), /cocher « Suit des leads »/);
  assert.match(phrasePortee('leads', { portee: 'siens', moi: PERSONNE, inconnu: true }), /n’ont pas pu être lus/);
  for (const quoi of ['chantiers', 'entretiens', 'sav']) assert.match(phrasePortee(quoi, { portee: 'siens', moi }), /au planning/);
});

test('devis : celui que j’ai créé, ou dont le lead m’est attribué', () => {
  assert.equal(devisEstLeMien({ created_by: moi.userId }, moi), true);
  assert.equal(devisEstLeMien({ created_by: 'autre', lead_assigned_user_id: moi.fiches[0] }, moi), true);
  assert.equal(devisEstLeMien({ created_by: 'autre', lead_assigned_user_id: 'fiche-d-un-collegue' }, moi), false);
  assert.equal(devisEstLeMien({ created_by: null, lead_assigned_user_id: null }, PERSONNE), false);
  assert.equal(devisEstLeMien(null, moi), false);
  assert.match(phrasePortee('devis', { portee: 'siens', moi }), /devis que vous avez créés/);
});
