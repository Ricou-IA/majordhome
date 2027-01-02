// scripts/voir-comme.test.mjs — ce qu'un membre voit et peut faire, et pourquoi
// node --test scripts/voir-comme.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voirComme } from '../src/lib/voirComme.js';
import { EDITABLE_ROLES, REGISTRY, expliquerPortee, resoudrePortee } from '../src/lib/permissionsRegistry.js';

const SETTINGS = { modules: { crm: true, entretiens: true, webshop: true } };
const de = (p) => voirComme({ role: 'commercial', permissionMap: {}, settings: SETTINGS, suitDesLeads: true, nbLeads: 3, ...p });
const droit = (vu, ressource, action) => vu.rubriques.flatMap((r) => r.ressources).find((r) => r.cle === ressource)?.droits.find((d) => d.cle === action);
const alertes = (vu) => vu.alertes.map((a) => a.texte).join(' | ');

test('la raison est l’étape de la chaîne qui a décidé, et la portée celle de tout le monde', () => {
  const map = { 'commercial:pipeline:view': 'tous', 'stagiaire:devis:create': 'aucun', 'commercial:clients:delete': 'tous' };
  assert.deepEqual(expliquerPortee(map, 'commercial', 'pipeline', 'view'), { portee: 'tous', raison: 'reglage' });
  assert.deepEqual(expliquerPortee(map, 'commercial', 'chantiers', 'view'), { portee: 'siens', raison: 'origine' });
  assert.deepEqual(expliquerPortee(map, 'commercial', 'clients', 'delete'), { portee: 'aucun', raison: 'verrou' }, 'un cadenas passe avant un réglage');
  assert.deepEqual(expliquerPortee(map, 'org_admin', 'clients', 'delete'), { portee: 'tous', raison: 'administrateur' });
  assert.deepEqual(expliquerPortee(map, 'commercial', 'pipeline', 'view', 'stagiaire'), { portee: 'siens', raison: 'origine' }, 'un profil maison ne suit plus son modèle');
  for (const role of [...EDITABLE_ROLES, 'org_admin']) {
    for (const [r, def] of Object.entries(REGISTRY)) {
      for (const a of Object.keys(def.actions)) assert.equal(expliquerPortee(map, role, r, a, 'stagiaire').portee, resoudrePortee(map, role, r, a, 'stagiaire'));
    }
  }
});

test('le stagiaire de Cimaj : ne suit pas de leads, et l’écran le dit', () => {
  const vu = de({ suitDesLeads: false, nbLeads: 0 });
  assert.match(alertes(vu), /n’en suit aucun : son écran Leads est vide/);
  assert.equal(droit(vu, 'pipeline', 'view').valeur, 'Les siens');
  assert.equal(droit(vu, 'pipeline', 'view').raison, null, 'droit d’origine : dit une fois, en tête');
  assert.equal(vu.origine, 'Sans précision, c’est le droit d’origine de « Commercial ».');
  assert.equal(droit(vu, 'clients', 'delete').raison, 'Réservé à l’administrateur');
  // « Tous » réglé par Kevin : plus rien à signaler
  const apres = de({ suitDesLeads: false, nbLeads: 0, permissionMap: { 'commercial:pipeline:view': 'tous' } });
  assert.equal(apres.alertes.length, 0);
  assert.equal(droit(apres, 'pipeline', 'view').raison, 'Réglé par vous sur « Commercial »');
});

test('leads attribués : comptés, et un nombre inconnu n’est jamais « aucun »', () => {
  assert.match(alertes(de({ nbLeads: 12 })), /12 leads lui sont attribués/);
  assert.match(alertes(de({ nbLeads: 1 })), /1 lead lui est attribué/);
  assert.match(alertes(de({ nbLeads: 0 })), /aucun ne lui est attribué/);
  assert.equal(alertes(de({ nbLeads: null })), '');
  assert.match(alertes(de({ nbLeads: 4, suitDesLeads: false })), /On ne peut plus lui en attribuer/);
  assert.equal(alertes(de({ role: 'technicien', nbLeads: 0, suitDesLeads: false })), '', 'un technicien ne voit pas les leads : rien à dire');
  assert.equal(alertes(de({ nbLeads: 0, settings: { modules: { ...SETTINGS.modules, crm: false } } })), '');
});

test('profil maison : ses réglages, son nom ; désactivé, ceux de son modèle et une alerte', () => {
  const map = { 'stagiaire:pipeline:view': 'tous', 'stagiaire:devis:create': 'aucun' };
  const profil = { label: 'Stagiaire', code: 'stagiaire', is_active: true };
  const vu = de({ permissionMap: map, profilMaison: profil });
  assert.equal(vu.nom, 'Stagiaire'); assert.equal(vu.cleProfil, 'stagiaire');
  assert.deepEqual([droit(vu, 'devis', 'create').valeur, droit(vu, 'devis', 'create').raison], ['Non', 'Réglé par vous sur « Stagiaire »']);
  assert.equal(droit(vu, 'clients', 'view').raison, null);
  const coupe = de({ permissionMap: map, profilMaison: { ...profil, is_active: false } });
  assert.equal(coupe.cleProfil, 'commercial');
  assert.equal(droit(coupe, 'devis', 'create').valeur, 'Oui');
  assert.match(alertes(coupe), /« Stagiaire » est désactivé : ce sont les droits de « Commercial »/);
});

test('administrateur : tout, sans grille à régler ni raison répétée', () => {
  const vu = de({ role: 'org_admin', suitDesLeads: false, nbLeads: 0 });
  assert.equal(vu.cleProfil, null); assert.equal(vu.origine, null);
  assert.equal(vu.alertes.length, 0);
  assert.ok(vu.rubriques.flatMap((r) => r.ressources).flatMap((r) => r.droits).every((d) => d.ouvert && d.raison === null));
});

test('module fermé : absent de la liste, nommé à la fin', () => {
  const vu = de({ settings: { modules: { crm: true, entretiens: false, webshop: false } } });
  assert.equal(droit(vu, 'boutique', 'view'), undefined);
  for (const nom of ['Boutique', 'Entretiens', 'SAV', 'Contrats']) assert.ok(vu.fermes.includes(nom), nom);
  assert.ok(!de({}).fermes.includes('Boutique'));
});

test('un droit plus large que la vue est signalé, sauf module fermé', () => {
  const map = { 'commercial:pipeline:edit': 'tous', 'commercial:chantiers:view': 'aucun' };
  assert.match(alertes(de({ permissionMap: map })), /Leads : « Modifier » est réglé plus large/);
  assert.match(alertes(de({ permissionMap: map })), /Chantiers : « Modifier »/);
});
