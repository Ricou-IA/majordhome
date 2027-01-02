// Tests du module pur src/lib/grilleDroits.js — ce que montre l'écran des droits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REGISTRY, porteeParDefaut } from '../src/lib/permissionsRegistry.js';
import { ACTIONS } from '../src/lib/permissions.js';
import { PRECISIONS, RUBRIQUES, droitsPlusLargesQueLaVue, reglagesPour, resumeProfil, rubriquesDroits } from '../src/lib/grilleDroits.js';

const TOUT = { modules: Object.fromEntries(['entretiens', 'maintenance', 'solaire', 'thermique', 'meta_ads', 'ia_service', 'webshop', 'communication', 'cedants', 'prospection', 'geogrid', 'climatisation'].map((m) => [m, true])) };
const parDefaut = (role) => (r, a) => porteeParDefaut(role, r, a);

test('toute ressource du registre est dans une rubrique, une seule fois, et toute action a son libellé', () => {
  const rangees = RUBRIQUES.flatMap((r) => r.ressources);
  assert.deepEqual([...rangees].sort(), Object.keys(REGISTRY).sort());
  const libelles = new Set(ACTIONS.map((a) => a.key));
  for (const def of Object.values(REGISTRY)) for (const a of Object.keys(def.actions)) assert.ok(libelles.has(a), a);
  for (const cle of Object.keys(PRECISIONS)) {
    const [r, a] = cle.split('.');
    assert.ok(REGISTRY[r]?.actions[a], cle);
  }
});

test('un module fermé ne montre pas ses droits', () => {
  const cles = (s) => rubriquesDroits(s).flatMap((r) => r.ressources.map((x) => x.cle));
  assert.ok(!cles({ modules: {} }).includes('entretiens'));
  for (const r of ['pv_calculator', 'boutique', 'campagnes', 'cedants', 'visibilite', 'contrats', 'facturation', 'clim']) assert.ok(!cles({ modules: {} }).includes(r), r);
  assert.ok(cles({ modules: {} }).includes('pipeline'));
  assert.deepEqual([...cles(TOUT)].sort(), Object.keys(REGISTRY).sort());
});

test('élargir « Modifier » élargit « Voir » ; réduire « Voir » réduit le reste', () => {
  assert.deepEqual(reglagesPour('pipeline', 'edit', 'tous', (a) => porteeParDefaut('commercial', 'pipeline', a)), [{ action: 'edit', portee: 'tous' }, { action: 'view', portee: 'tous' }]);
  assert.deepEqual(reglagesPour('pipeline', 'view', 'aucun', (a) => porteeParDefaut('commercial', 'pipeline', a)), [{ action: 'view', portee: 'aucun' }, { action: 'edit', portee: 'aucun' }]);
  assert.deepEqual(reglagesPour('pipeline', 'view', 'tous', (a) => porteeParDefaut('commercial', 'pipeline', a)), [{ action: 'view', portee: 'tous' }]);
  assert.deepEqual(reglagesPour('chantiers', 'view', 'aucun', (a) => porteeParDefaut('technicien', 'chantiers', a)), [{ action: 'view', portee: 'aucun' }, { action: 'receptionner', portee: 'aucun' }]);
  // un droit en oui / non n'entraîne rien
  assert.deepEqual(reglagesPour('devis', 'edit', 'aucun', (a) => porteeParDefaut('commercial', 'devis', a)), [{ action: 'edit', portee: 'aucun' }]);
  assert.deepEqual(reglagesPour('entretiens', 'edit', 'tous', (a) => porteeParDefaut('commercial', 'entretiens', a)), [{ action: 'edit', portee: 'tous' }]);
});

test('Cimaj : « modifier tous » avec « voir les siens » est signalé, les profils livrés ne le sont pas', () => {
  for (const role of ['team_leader', 'commercial', 'technicien']) assert.deepEqual(droitsPlusLargesQueLaVue(parDefaut(role)), []);
  const cimaj = (r, a) => (r === 'pipeline' && a === 'edit' ? 'tous' : porteeParDefaut('commercial', r, a));
  assert.deepEqual(droitsPlusLargesQueLaVue(cimaj), [{ resource: 'pipeline', action: 'edit' }]);
});

test('le profil se lit en phrases', () => {
  assert.deepEqual(resumeProfil(parDefaut('commercial'), { modules: {} }), [
    'Voit ses leads, ses chantiers, les devis et les clients.',
    'Crée des leads, des clients, des devis et des rendez-vous.',
    'Ne voit pas les marges des devis.',
  ]);
  assert.deepEqual(resumeProfil(parDefaut('technicien'), TOUT), [
    'Voit tous les chantiers, tous les entretiens, tous les SAV et les clients.',
    'Ne crée rien.',
    'Ne voit ni les leads, ni les devis.',
  ]);
  assert.deepEqual(resumeProfil(() => 'aucun', TOUT)[0], 'Ne voit ni leads, ni chantiers, ni clients.');
});
