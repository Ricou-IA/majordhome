// scripts/permissions-resolve.test.mjs — chaîne de résolution front = chaîne de role_can (spec profils maison § 4.1)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REGISTRY, resolvePermission, resoudrePortee, porteeParDefaut, lirePortee, autorise, appDefault, iterAppDefaults,
} from '../src/lib/permissionsRegistry.js';
import { buildPermissionMap } from '../src/lib/permissions.js';

// Défauts du registre utilisés comme repères (si le registre change, adapter ici, pas la chaîne)
assert.equal(appDefault('technicien', 'pipeline', 'view'), false);
assert.equal(appDefault('technicien', 'clients', 'edit'), true);
assert.equal(appDefault('technicien', 'clients', 'create'), false);

test('sans profil maison : surcharge du rôle puis défaut (comportement inchangé)', () => {
  assert.equal(resolvePermission(null, 'technicien', 'pipeline', 'view'), false);
  assert.equal(resolvePermission({ 'technicien:pipeline:view': true }, 'technicien', 'pipeline', 'view'), true);
  assert.equal(resolvePermission({}, 'org_admin', 'pipeline', 'delete'), true);
});

test('un profil maison a ses réglages, puis les droits d’origine ; il ne suit pas le profil dont il part', () => {
  const map = { 'secretaire:pipeline:view': true, 'technicien:pipeline:view': false };
  assert.equal(resolvePermission(map, 'technicien', 'pipeline', 'view', 'secretaire'), true);
  // réglage posé sur le technicien APRÈS la création du profil : sans effet sur lui (20270109_1)
  assert.equal(resolvePermission({ 'technicien:clients:create': true }, 'technicien', 'clients', 'create', 'secretaire'), false);
  assert.equal(resolvePermission({ 'technicien:clients:create': true }, 'technicien', 'clients', 'create'), true);
  // pas de réglage → droits d'origine
  assert.equal(resolvePermission({}, 'technicien', 'clients', 'edit', 'secretaire'), true);
  assert.equal(resolvePermission({}, 'technicien', 'clients', 'create', 'secretaire'), false);
});

test('un réglage du profil à non l’emporte sur les droits d’origine', () => {
  const map = { 'secretaire:clients:edit': false };
  assert.equal(resolvePermission(map, 'technicien', 'clients', 'edit', 'secretaire'), false);
});

test('org_admin reste bypass quel que soit le code', () => {
  assert.equal(resolvePermission({ 'secretaire:clients:delete': false }, 'org_admin', 'clients', 'delete', 'secretaire'), true);
});

test('code maison null / vide = pas de profil', () => {
  assert.equal(resolvePermission({ 'secretaire:pipeline:view': true }, 'technicien', 'pipeline', 'view', null), false);
  assert.equal(resolvePermission({ 'secretaire:pipeline:view': true }, 'technicien', 'pipeline', 'view', ''), false);
});

test('ressource articles : responsable édite, commercial non', () => {
  assert.equal(resolvePermission(new Map(), 'team_leader', 'articles', 'edit'), true);
  assert.equal(resolvePermission(new Map(), 'commercial', 'articles', 'edit'), false);
});

test('documents : la bibliothèque à tous, le dépôt large au responsable seul', () => {
  for (const r of ['team_leader', 'commercial', 'technicien']) assert.equal(appDefault(r, 'documents', 'view'), true);
  assert.equal(appDefault('team_leader', 'documents', 'deposer_large'), true);
  assert.equal(appDefault('commercial', 'documents', 'deposer_large'), false);
  assert.equal(appDefault('technicien', 'documents', 'deposer_large'), false);
  assert.equal(resolvePermission({ 'technicien:documents:deposer_large': true }, 'technicien', 'documents', 'deposer_large'), true);
});

// ── Portée (refonte 2026-12-30) ─────────────────────────────────────────────

test('portées par défaut : un commercial a les siens, un responsable tout', () => {
  assert.equal(porteeParDefaut('commercial', 'pipeline', 'view'), 'siens');
  assert.equal(porteeParDefaut('commercial', 'pipeline', 'edit'), 'siens');
  assert.equal(porteeParDefaut('team_leader', 'pipeline', 'view'), 'tous');
  assert.equal(porteeParDefaut('technicien', 'pipeline', 'view'), 'aucun');
  assert.equal(porteeParDefaut('technicien', 'chantiers', 'view'), 'tous');
  // le technicien ne modifie pas un chantier, mais il réceptionne une pose
  assert.equal(porteeParDefaut('technicien', 'chantiers', 'edit'), 'aucun');
  assert.equal(porteeParDefaut('technicien', 'chantiers', 'receptionner'), 'tous');
  assert.equal(porteeParDefaut('commercial', 'inconnu', 'view'), 'aucun');
});

test('« voir » ouvre la page dès « les siens » ; agir sur tout exige « tous »', () => {
  assert.equal(autorise('siens', 'view'), true);
  assert.equal(autorise('siens', 'edit'), false);
  assert.equal(autorise('tous', 'edit'), true);
  assert.equal(autorise('aucun', 'view'), false);
  assert.equal(resolvePermission({}, 'commercial', 'pipeline', 'view'), true);
  assert.equal(resolvePermission({}, 'commercial', 'pipeline', 'edit'), false);
});

test('Cimaj : « voir tous » posé sur Commercial, les autres entreprises gardent « les siens »', () => {
  const map = buildPermissionMap([
    { role: 'commercial', resource: 'pipeline', action: 'view', allowed: true, portee: 'tous' },
    { role: 'commercial', resource: 'chantiers', action: 'view', allowed: false, portee: null },
  ]);
  assert.equal(resoudrePortee(map, 'commercial', 'pipeline', 'view'), 'tous');
  assert.equal(resoudrePortee(map, 'commercial', 'chantiers', 'view'), 'aucun');
  assert.equal(resoudrePortee({}, 'commercial', 'pipeline', 'view'), 'siens');
});

test('profil maison : sa portée l’emporte sur celle du modèle', () => {
  const map = { 'stagiaire:pipeline:view': 'tous', 'commercial:pipeline:view': 'aucun' };
  assert.equal(resoudrePortee(map, 'commercial', 'pipeline', 'view', 'stagiaire'), 'tous');
  assert.equal(resoudrePortee(map, 'commercial', 'pipeline', 'view'), 'aucun');
});

test('cadenas : administrateur seul, une surcharge n’y change rien', () => {
  const map = { 'team_leader:clients:delete': true, 'team_leader:pipeline:delete': 'tous' };
  assert.equal(resoudrePortee(map, 'team_leader', 'clients', 'delete'), 'aucun');
  assert.equal(resoudrePortee(map, 'team_leader', 'pipeline', 'delete'), 'aucun');
  assert.equal(resoudrePortee(map, 'org_admin', 'pipeline', 'delete'), 'tous');
  // les devis, eux, se règlent par entreprise (Eric 2026-12-30)
  assert.equal(resoudrePortee({ 'commercial:devis:delete': true }, 'commercial', 'devis', 'delete'), 'tous');
});

test('« les siens » sur un droit sans propriétaire vaut « oui », jamais un entre-deux', () => {
  assert.equal(resoudrePortee({ 'commercial:devis:create': 'siens' }, 'commercial', 'devis', 'create'), 'tous');
});

test('lirePortee : ligne de base, portée, booléen', () => {
  assert.equal(lirePortee({ allowed: true, portee: 'siens' }), 'siens');
  assert.equal(lirePortee({ allowed: true, portee: null }), 'tous');
  assert.equal(lirePortee({ allowed: false, portee: 'tous' }), 'aucun');
  assert.equal(lirePortee('siens'), 'siens');
  assert.equal(lirePortee(true), 'tous');
  assert.equal(lirePortee(undefined), 'aucun');
});

test('registre : une portée « siens » n’est posée que sur une action à portées ; cadenas = personne', () => {
  for (const [resource, def] of Object.entries(REGISTRY)) {
    for (const [action, spec] of Object.entries(def.actions)) {
      const valeurs = Object.values(spec.default);
      if (!spec.portees) assert.ok(!valeurs.includes('siens'), `${resource}.${action}`);
      if (spec.verrou) assert.deepEqual([...new Set(valeurs)], ['aucun'], `${resource}.${action}`);
    }
  }
  const lead = [...iterAppDefaults()].find((l) => l.role === 'commercial' && l.resource === 'pipeline' && l.action === 'view');
  assert.deepEqual(lead, { role: 'commercial', resource: 'pipeline', action: 'view', allowed: true, portee: 'siens', portees: true, verrou: false });
});
