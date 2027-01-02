// scripts/geogrid-scan-edge.test.mjs — garde et bornes de l'edge geogrid-scan
// node --test scripts/geogrid-scan-edge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { refusDuScan, geogridOuvert, COTE_MAX, COMMUNES_MAX } from '../supabase/functions/geogrid-scan/regles.js';

const lire = (chemin) => readFileSync(new URL(`../${chemin}`, import.meta.url), 'utf8');
const base = {
  keyword: 'poêle à bois', businessName: 'Atelier Martin', centerLat: 43.9, centerLng: 1.9,
  orgId: '00000000-0000-4000-8000-000000000001',
};
const communes = (n) => Array.from({ length: n }, (_, i) => ({ name: `C${i}`, code: String(i), lat: 43.9, lng: 1.9 }));

test('les grilles et les communes proposées à l’écran passent', () => {
  for (const gridSize of [5, 7, 9]) assert.equal(refusDuScan({ ...base, gridSize }), null);
  assert.equal(refusDuScan(base), null, 'valeurs par défaut');
  assert.equal(refusDuScan({ ...base, mode: 'cities', points: communes(314) }), null, 'le Tarn entier');
});

test('au-delà des bornes, refus avant tout appel facturé', () => {
  for (const gridSize of [COTE_MAX + 1, 500, 0, -3, 7.5, '7', NaN, null]) assert.ok(refusDuScan({ ...base, gridSize }), String(gridSize));
  assert.ok(refusDuScan({ ...base, mode: 'cities', points: communes(COMMUNES_MAX + 1) }));
  assert.ok(refusDuScan({ ...base, mode: 'cities', points: [] }));
  assert.ok(refusDuScan({ ...base, mode: 'cities', points: { length: 3 } }));
  assert.ok(refusDuScan({ ...base, mode: 'cities', points: [{ lat: 'x', lng: 1 }] }));
  assert.ok(refusDuScan({ ...base, mode: 'autre' }));
});

test('champs manquants ou mal formés : refus', () => {
  for (const cle of ['keyword', 'businessName', 'centerLat', 'centerLng', 'orgId']) assert.ok(refusDuScan({ ...base, [cle]: undefined }), cle);
  assert.ok(refusDuScan({ ...base, orgId: 'mayer' }));
  assert.ok(refusDuScan({ ...base, centerLat: 0, centerLng: 0 }), 'aucune ville choisie');
  assert.ok(refusDuScan(null));
});

test('module GeoGrid : ouvert seulement par un drapeau explicite', () => {
  assert.equal(geogridOuvert({ modules: { geogrid: true } }), true);
  assert.equal(geogridOuvert({ modules: { geogrid: false } }), false);
  assert.equal(geogridOuvert({}), false);
  assert.equal(geogridOuvert(null), false);
});

test('l’edge vérifie l’appelant avant d’appeler Google', () => {
  const source = lire('supabase/functions/geogrid-scan/index.ts');
  const adhesion = source.indexOf('await requireOrgMembership(req, { orgId, orgSettingsFilter: geogridOuvert })');
  const droit = source.indexOf('await droitRefuse(req, auth.orgId, "visibilite", "view")');
  assert.ok(adhesion > 0 && droit > adhesion, 'gardes absentes ou dans le désordre');
  assert.ok(droit < source.indexOf('await searchNearby('), 'les gardes passent avant la recherche');
  assert.ok(source.includes('if (refusDroit) return refusDroit;'));
  assert.ok(source.includes('if (!auth.ok) return auth.response;'));
  assert.match(lire('supabase/config.toml'), /\[functions\.geogrid-scan\]\r?\nverify_jwt = true/);
});
