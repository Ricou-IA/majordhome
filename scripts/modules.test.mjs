// scripts/modules.test.mjs — registre des modules (src/lib/modules.js)
// node --test scripts/modules.test.mjs
//
// Le registre porte le découpage COMMERCIAL d'Arpet (socle + modules
// vendables) ; la page Paramètres l'affiche tel quel. Ce test garantit ce qui
// ne se voit pas à l'écran : pas de doublon, et surtout aucune tuile vers une
// route absente de routes.jsx (trois tuiles 404 ont vécu des mois, 2026-09-12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MODULES, CATALOGUE, tuilesParametrage, moduleActif, modulesVisibles, peutOuvrirParametres, crmActif,
  modulesEffectifs, validerModules, accueilSansCrm, moduleDeRoute, ressourceOuverte,
  FONCTIONS_IA, iaOuverte, fonctionIaDeRoute,
} from '../src/lib/modules.js';

const routesSource = readFileSync(new URL('../src/apps/artisan/routes.jsx', import.meta.url), 'utf8');
const routesDeclarees = new Set([...routesSource.matchAll(/path:\s*'(settings(?:\/[a-z-]+){0,2})'/g)].map((m) => `/${m[1]}`));

test('le socle est le premier module et chaque module a au moins une tuile', () => {
  assert.equal(MODULES[0].key, 'socle');
  for (const m of MODULES) {
    assert.ok(m.label, `module ${m.key} sans libellé`);
    assert.ok(m.tiles.length >= 1, `module ${m.key} sans tuile`);
  }
});

test('clés de modules, clés de tuiles et routes sont uniques', () => {
  const cles = MODULES.map((m) => m.key);
  assert.equal(new Set(cles).size, cles.length);
  const tuiles = tuilesParametrage();
  const clesTuiles = tuiles.map((t) => t.key);
  assert.equal(new Set(clesTuiles).size, clesTuiles.length);
  const hrefs = tuiles.map((t) => t.href);
  assert.equal(new Set(hrefs).size, hrefs.length);
});

test('chaque tuile est complète et pointe vers une route déclarée dans routes.jsx', () => {
  for (const t of tuilesParametrage()) {
    assert.ok(t.title && t.description && t.icon, `tuile ${t.key} incomplète`);
    // une tuile peut viser une sous-page : la ligne suivante garde le 404
    assert.match(t.href, /^\/settings\/[a-z-]+(\/[a-z-]+)?$/, `tuile ${t.key} : href hors /settings/*`);
    assert.ok(routesDeclarees.has(t.href), `tuile ${t.key} → ${t.href} : aucune route dans routes.jsx (404 garanti)`);
  }
});

test('tuilesParametrage conserve l’ordre des modules et porte le module de chaque tuile', () => {
  const tuiles = tuilesParametrage();
  const ordreModules = [...new Set(tuiles.map((t) => t.module))];
  assert.deepEqual(ordreModules, MODULES.map((m) => m.key));
});

test('catalogue : clés uniques, CRM en tête, chaque module activable a un groupe de Paramètres (sauf le CRM)', () => {
  const cles = CATALOGUE.map((m) => m.key);
  assert.equal(new Set(cles).size, cles.length);
  assert.equal(cles[0], 'crm');
  for (const m of CATALOGUE) {
    assert.equal(typeof m.parDefaut, 'boolean', `${m.key} sans parDefaut`);
    assert.ok(m.label && m.description, `${m.key} incomplet`);
    if (m.key !== 'crm' && !m.sansReglage) assert.ok(MODULES.some((g) => g.key === m.key), `${m.key} sans groupe de Paramètres`);
  }
  assert.ok(!cles.includes('socle'), 'le socle n’est pas activable');
  // sous-module de Devis (Eric 2026-12-24) : Baikal n'a que l'ordre et le libellé pour le montrer
  assert.equal(cles[1], 'aides');
  assert.match(CATALOGUE[1].label, /^Devis/);
});

test('moduleActif : drapeau booléen explicite, sinon défaut du catalogue ; socle toujours ouvert', () => {
  assert.equal(moduleActif({}, 'socle'), true);
  assert.equal(moduleActif(null, 'crm'), true);
  assert.deepEqual(CATALOGUE.filter((m) => moduleActif({}, m.key)).map((m) => m.key), ['crm'], 'sans drapeau, seule l’offre de base est ouverte');
  assert.equal(moduleActif({}, 'communication'), false);
  assert.equal(moduleActif({}, 'maintenance'), false);
  assert.equal(moduleActif({}, 'aides'), false, 'le calcul des aides s’ouvre entreprise par entreprise');
  assert.equal(moduleActif({ modules: { communication: true } }, 'communication'), true);
  assert.equal(moduleActif({ modules: { communication: 'true' } }, 'communication'), false, 'une chaîne n’ouvre rien');
  assert.equal(moduleActif({ modules: { solaire: false } }, 'solaire'), false);
  assert.equal(moduleActif({ modules: { inconnu: true } }, 'inconnu'), false, 'clé hors catalogue = fermée');
  assert.equal(crmActif({ modules: { crm: false } }), false);
});

test('ressourceOuverte : contrats et SAV suivent le module Entretiens, les autres droits n’en dépendent pas', () => {
  for (const r of ['entretiens', 'sav']) {
    assert.equal(ressourceOuverte({ modules: { entretiens: true } }, r), true, r);
    assert.equal(ressourceOuverte({ modules: { entretiens: false } }, r), false, r);
  }
  for (const r of ['clients', 'devis', 'pipeline', 'planning', 'chantiers']) {
    assert.equal(ressourceOuverte({ modules: { entretiens: false } }, r), true, r);
  }
});

test('modulesVisibles : un module fermé disparaît des Paramètres ; sans CRM seules les tuiles horsCrm du socle restent', () => {
  const cles = (s) => modulesVisibles(s, { isOrgAdmin: true }).map((m) => m.key);
  assert.deepEqual(cles({}), ['socle']);
  assert.deepEqual(cles({ modules: { entretiens: true, solaire: true, thermique: true } }), ['socle', 'entretiens', 'solaire', 'thermique']);
  assert.ok(cles({ modules: { maintenance: true } }).includes('maintenance'));
  assert.ok(!cles({ modules: { solaire: false } }).includes('solaire'));
  const s = { modules: { maintenance: true, crm: false, entretiens: false, solaire: false, thermique: false } };
  const tuiles = modulesVisibles(s, { isOrgAdmin: true }).flatMap((m) => m.tiles.map((t) => t.key));
  assert.deepEqual(tuiles.sort(), ['maintenance', 'organization']);
  assert.deepEqual(modulesVisibles(s, { isOrgAdmin: false }), []);
});

test('modulesVisibles : le catalogue n’a plus de tuile (entrée « Catalogue » du menu, Eric 2026-12-20)', () => {
  const canTeamLeader = (r, a) => r === 'articles' && (a === 'edit' || a === 'view');
  const tuiles = (ctx) => modulesVisibles({}, ctx).flatMap((m) => m.tiles);
  assert.deepEqual(tuiles({ isOrgAdmin: false, can: canTeamLeader }), [], 'un team_leader n’a plus de tuile : son catalogue est au menu');
  assert.equal(peutOuvrirParametres({}, { isOrgAdmin: false, can: canTeamLeader }), false);
  const doublons = tuiles({ isOrgAdmin: true }).filter((t) => /^\/(settings\/suppliers|catalogue)/.test(t.href));
  assert.deepEqual(doublons, [], 'pas deux entrées de navigation pour le même usage');
});

test('modulesEffectifs : état de chaque module du catalogue, défauts appliqués', () => {
  assert.deepEqual(modulesEffectifs({ modules: { maintenance: true, crm: false } }), {
    crm: false, entretiens: false, communication: false, telephonie: false, solaire: false, thermique: false, webshop: false, climatisation: false, fumisterie: false, cedants: false, prospection: false, geogrid: false, meta_ads: false, maintenance: true, dpe: false, aides: false, ia: false, ia_service: false,
  });
});

test('validerModules : refuse objet vide, valeur non booléenne, clé hors catalogue', () => {
  assert.deepEqual(validerModules({ maintenance: true, crm: false }), { ok: true, modules: { maintenance: true, crm: false } });
  assert.equal(validerModules({}).erreur, 'invalid_body');
  assert.equal(validerModules(null).erreur, 'invalid_body');
  assert.equal(validerModules([true]).erreur, 'invalid_body');
  assert.equal(validerModules({ crm: 'false' }).erreur, 'invalid_body');
  assert.deepEqual(validerModules({ crm: true, inconnu: true, socle: false }), { ok: false, erreur: 'unknown_module', inconnues: ['inconnu', 'socle'] });
});

test('accueilSansCrm : premier module ouvert qui a un écran, sinon Paramètres', () => {
  assert.equal(accueilSansCrm({ modules: { crm: false, entretiens: true, solaire: true, maintenance: true } }), '/entretiens');
  assert.equal(accueilSansCrm({ modules: { crm: false, solaire: true, maintenance: true } }), '/solaire');
  assert.equal(accueilSansCrm({ modules: { crm: false, entretiens: false, solaire: false, thermique: false, maintenance: true } }), '/maintenance');
  assert.equal(accueilSansCrm({ modules: { crm: false, entretiens: false, solaire: false, thermique: false } }), '/settings');
});

test('moduleDeRoute : chaque route de routes.jsx appartient au socle ou à un module du catalogue', () => {
  const chemins = [...routesSource.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(chemins.length > 30, 'routes.jsx non lu');
  const cles = new Set(['socle', ...CATALOGUE.map((m) => m.key)]);
  for (const c of chemins) {
    assert.ok(cles.has(moduleDeRoute(c)), `route ${c} : module ${moduleDeRoute(c)} inconnu`);
  }
  assert.equal(moduleDeRoute('entretiens'), 'entretiens');
  assert.equal(moduleDeRoute('clients/:clientId/contrat/signer'), 'entretiens');
  assert.equal(moduleDeRoute('solaire/historique'), 'solaire');
  assert.equal(moduleDeRoute('settings/sms'), 'communication');
  assert.equal(moduleDeRoute('settings/emails'), 'communication');
  assert.equal(moduleDeRoute('settings/communication'), 'communication');
  assert.equal(moduleDeRoute('mailing'), 'communication', 'le mailing suit le module qui règle son adresse');
  assert.equal(moduleDeRoute('settings/telephonie'), 'telephonie');
  assert.equal(moduleDeRoute('maintenance'), 'maintenance');
  assert.equal(moduleDeRoute('webshop'), 'webshop');
  assert.equal(moduleDeRoute('settings/webshop'), 'webshop');
  assert.equal(moduleDeRoute('clim'), 'climatisation');
  assert.equal(moduleDeRoute('settings/clim'), 'climatisation');
  assert.equal(moduleDeRoute('settings/fumisterie'), 'fumisterie');
  assert.equal(moduleDeRoute('cedants'), 'cedants');
  assert.equal(moduleDeRoute('prospection'), 'prospection');
  assert.equal(moduleDeRoute('geogrid'), 'geogrid');
  assert.equal(moduleDeRoute('meta-ads'), 'meta_ads');
  assert.equal(moduleDeRoute('clients/:id'), 'crm');
  assert.equal(moduleDeRoute('route-future-non-declaree'), 'crm', 'par défaut une route appartient au CRM');
});

test('Webshop et Climatisation sont des modules : fermés sans drapeau, ouverts sur drapeau, hors du socle', () => {
  assert.equal(moduleActif({}, 'webshop'), false);
  assert.equal(moduleActif({}, 'climatisation'), false);
  assert.equal(moduleActif({ modules: { webshop: true, climatisation: true } }, 'webshop'), true);
  assert.equal(moduleActif({ modules: { webshop: true, climatisation: true } }, 'climatisation'), true);
  const socle = MODULES.find((m) => m.key === 'socle').tiles.map((t) => t.key);
  assert.ok(!socle.includes('webshop') && !socle.includes('clim'), 'les deux tuiles ne sont plus dans le socle');
  const groupes = (settings) => modulesVisibles(settings, { isOrgAdmin: true }).map((m) => m.key);
  assert.ok(!groupes({}).includes('webshop') && !groupes({}).includes('climatisation'));
  assert.deepEqual(groupes({ modules: { webshop: true, climatisation: true } }).filter((k) => ['webshop', 'climatisation'].includes(k)), ['webshop', 'climatisation']);
});

test('Cédants, Prospection, GeoGrid et Meta Ads sont des modules fermés sans drapeau', () => {
  for (const k of ['cedants', 'prospection', 'geogrid', 'meta_ads']) {
    assert.equal(moduleActif({}, k), false, k);
    assert.equal(moduleActif({ modules: { [k]: true } }, k), true, k);
  }
});

test('une tuile « si » ne s’affiche que si son réglage sert : Plan comptable seulement avec Pennylane', () => {
  const tuiles = (settings) => modulesVisibles(settings, { isOrgAdmin: true }).flatMap((m) => m.tiles.map((t) => t.key));
  assert.ok(!tuiles({}).includes('plan-comptable'));
  assert.ok(!tuiles({ pennylane: { enabled: false } }).includes('plan-comptable'));
  assert.ok(tuiles({ pennylane: { enabled: true } }).includes('plan-comptable'));
  assert.ok(tuiles({}).includes('pennylane'), 'la tuile Facturation, qui porte le lien Pennylane, reste visible');
});

test('modules IA : palier `ia` et interrupteur `ia_service` fermés par défaut', () => {
  assert.equal(moduleActif({}, 'ia'), false);
  assert.equal(moduleActif({}, 'ia_service'), false);
  assert.equal(moduleActif({ modules: { ia_service: true } }, 'ia_service'), true);
  for (const k of ['ia', 'ia_service']) {
    const m = CATALOGUE.find((x) => x.key === k);
    assert.ok(m, `${k} absent du catalogue`);
    assert.equal(m.parDefaut, false);
  }
});

test('Fonctions IA : tuile « Utilisation de l’IA » dans le groupe ia_service, route rattachée, visible seulement module ouvert', () => {
  const groupe = MODULES.find((m) => m.key === 'ia_service');
  assert.ok(groupe, 'groupe ia_service absent');
  const tuile = groupe.tiles.find((t) => t.key === 'ia');
  assert.ok(tuile, 'tuile ia absente');
  assert.equal(tuile.href, '/settings/ia');
  assert.equal(tuile.adminOnly, true);
  assert.equal(moduleDeRoute('settings/ia'), 'ia_service');
  assert.ok(!CATALOGUE.find((m) => m.key === 'ia_service').sansReglage, 'ia_service a maintenant sa tuile');
  const cles = (settings) => modulesVisibles(settings, { isOrgAdmin: true }).flatMap((m) => m.tiles.map((t) => t.key));
  assert.ok(!cles({}).includes('ia'), 'tuile cachée quand ia_service est fermé');
  assert.ok(cles({ modules: { ia_service: true } }).includes('ia'), 'tuile visible quand ia_service est ouvert');
  assert.ok(!modulesVisibles({ modules: { ia_service: true } }, { isOrgAdmin: false }).flatMap((m) => m.tiles).some((t) => t.key === 'ia'), 'réservée à l’admin');
});

// Arpet se vend complet sans IA ; l'option IA augmente les modules déjà pris (Eric 2026-12-24).
test('iaOuverte : il faut l’option IA ET le module amélioré, jamais l’un sans l’autre', () => {
  const avec = (...cles) => ({ modules: Object.fromEntries(cles.map((k) => [k, true])) });
  for (const f of ['depannage', 'documentation']) {
    assert.equal(iaOuverte(avec('ia_service'), f), false, `${f} : option IA sans Entretiens`);
    assert.equal(iaOuverte(avec('entretiens'), f), false, `${f} : Entretiens sans option IA`);
    assert.equal(iaOuverte(avec('entretiens', 'ia_service'), f), true, f);
  }
  assert.equal(iaOuverte(avec('communication'), 'redaction'), false, 'la rédaction assistée est un supplément');
  assert.equal(iaOuverte(avec('ia_service'), 'redaction'), false);
  assert.equal(iaOuverte(avec('communication', 'ia_service'), 'redaction'), true);
  for (const f of ['assistant', 'offre_fournisseur', 'catalogue', 'appareil', 'compte_rendu_vocal', 'documents_entreprise']) {
    assert.equal(iaOuverte(avec('ia_service'), f), true, `${f} : l’offre de base suffit, avec l’option IA`);
    assert.equal(iaOuverte({}, f), false, f);
  }
  assert.equal(iaOuverte({ modules: { ia_service: true, crm: false } }, 'assistant'), false);
});

test('iaOuverte : une fonction inconnue est fermée, une valeur non booléenne n’ouvre rien', () => {
  const tout = { modules: Object.fromEntries(CATALOGUE.map((m) => [m.key, true])) };
  for (const f of ['inconnue', '', undefined, 'toString', 'constructor']) assert.equal(iaOuverte(tout, f), false, String(f));
  assert.equal(iaOuverte({ modules: { ia_service: 'true', entretiens: true } }, 'depannage'), false);
  assert.equal(iaOuverte(null, 'assistant'), false);
});

test('FONCTIONS_IA : chaque fonction améliore le socle ou un module du catalogue, jamais l’IA elle-même', () => {
  const cles = new Set(['socle', ...CATALOGUE.map((m) => m.key)]);
  for (const [f, m] of Object.entries(FONCTIONS_IA)) {
    assert.ok(cles.has(m), `${f} : module ${m} inconnu`);
    assert.ok(!['ia', 'ia_service'].includes(m), f);
  }
});

test('fonctionIaDeRoute : Assistant et Bibliothèque suivent leur fonction IA, les autres routes leur module', () => {
  assert.equal(fonctionIaDeRoute('assistant'), 'assistant');
  assert.equal(fonctionIaDeRoute('bibliotheque'), 'documentation');
  assert.equal(fonctionIaDeRoute('settings/ia'), null, 'la consommation se lit dès l’option ouverte');
  assert.equal(fonctionIaDeRoute('entretiens'), null);
  const ecran = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(ecran, /fonctionIa=\{fonctionIaDeRoute\(route\.path\)\}/, 'App.jsx passe la fonction IA à la garde');
});

// Le drapeau `ia_service` seul ne dit pas quel module il améliore : un écran demande toujours iaOuverte(settings, fonction).
test('aucun écran ne lit le drapeau `ia_service` directement', () => {
  const racine = fileURLToPath(new URL('../src/', import.meta.url));
  const fautifs = fs.readdirSync(racine, { recursive: true })
    .filter((f) => /\.jsx?$/.test(f) && path.basename(f) !== 'modules.js')
    .filter((f) => /moduleActif\([^\n]*['"]ia_service['"]/.test(fs.readFileSync(path.join(racine, f), 'utf8')));
  assert.deepEqual(fautifs, []);
});

// Toute l'IA en un module (Eric 2026-12-05) : `ia_service` ouvre la notice, la documentation, l'Assistant et la
// recherche web ; les anciennes clés ne sont plus au catalogue et n'ouvrent plus rien.
test('IA en un seul module : les anciennes clés n’existent plus, l’Assistant suit ia_service', () => {
  for (const k of ['assistant', 'exploration_base', 'questions_documents']) {
    assert.ok(!CATALOGUE.some((m) => m.key === k), `${k} encore au catalogue`);
    assert.equal(moduleActif({ modules: { [k]: true } }, k), false);
    assert.equal(validerModules({ [k]: true }).erreur, 'unknown_module');
  }
  assert.equal(moduleDeRoute('assistant'), 'ia_service');
  assert.equal(moduleDeRoute('bibliotheque'), 'ia_service', 'la Bibliothèque n’est pas dans l’offre de base');
  assert.equal(moduleDeRoute('chantiers'), 'crm', 'les chantiers restent dans l’offre de base');
  assert.equal(CATALOGUE.find((m) => m.key === 'ia_service').label, 'Intelligence artificielle');
});
