// Gabarit ajusté à la configuration (src/lib/fumisterie/adaptation.js) : diamètres proposés et raccordement
// concentrique (Eric 2026-12-11 : « il faut descendre jusqu'au poêle en coaxial », « proposer du 200 n'est pas
// possible » pour un poêle à granulés).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gabaritPourConfiguration, raccordementConcentrique, diametresProposes, estPoeleAGranules } from '../../src/lib/fumisterie/adaptation.js';
import { validerReleve } from '../../src/lib/fumisterie/index.js';
import { geometrieG1 } from '../../src/lib/fumisterie/gabarits/g1.js';
import { controlesG1 } from '../../src/lib/fumisterie/controles.js';
import { construireScene } from '../../src/lib/fumisterie/scene.js';
import { buildFumisterieConfig } from '../../src/lib/fumisterie/config.js';

const lire = (f) => JSON.parse(readFileSync(new URL(`./data/${f}`, import.meta.url), 'utf8'));
const G1 = lire('gabarit-g1.json');
const BIBLIO = JSON.parse(readFileSync(new URL('../../docs/devis-fumisterie/bibliotheque_configurations_modinox_v1.json', import.meta.url), 'utf8'));
const conf = (code) => { const c = BIBLIO.configurations.find((x) => x.id.startsWith(`${code}-`)); return { code, appareils: c.criteres.appareils, combustibles: c.criteres.combustibles }; };
const composants = (code) => lire(`cfg${code.slice(4)}-composants.json`);
const ajuste = (code, criteres = null) => gabaritPourConfiguration(G1, { configuration: conf(code), composants: composants(code), criteres });
const param = (g, cle) => g.troncons.flatMap((t) => t.parametres).find((p) => p.cle === cle);
const troncon = (g, type) => g.troncons.find((t) => t.type === type);

test('raccordement concentrique : toutes les pièces du raccordement en PLA (CFG-28, CFG-48), pas pour un raccordement émaillé ou mixte', () => {
  assert.equal(raccordementConcentrique(composants('CFG-28')), true);
  assert.equal(raccordementConcentrique(composants('CFG-48')), true);
  for (const code of ['CFG-24', 'CFG-32', 'CFG-40', 'CFG-42']) assert.equal(raccordementConcentrique(composants(code)), false, code);
  assert.equal(raccordementConcentrique([]), false);
});

test('CFG-28 poêle à granulés PLA : Ø80 et Ø100 seulement, défaut Ø80, raccordement concentrique', () => {
  const g = ajuste('CFG-28');
  assert.deepEqual(param(g, 'diametre').choix, [80, 100]);
  assert.equal(param(g, 'diametre').defaut, 80);
  assert.equal(troncon(g, 'raccordement_sp').libelle, 'Raccordement concentrique');
  assert.equal(g.raccordement, 'concentrique');
  assert.deepEqual(param(G1, 'diametre').choix, [80, 100, 130, 150, 180, 200], 'le gabarit reçu reste intact');
  assert.equal(validerReleve(g, { ...Object.fromEntries(g.troncons.flatMap((t) => t.parametres).map((p) => [p.cle, p.defaut])), diametre: 200 }).ok, false);
});

test('CFG-48 chaudière à granulés PLA : Ø80, Ø100, Ø130 (gamme PLA), jamais Ø150 ou plus', () => {
  assert.deepEqual(param(ajuste('CFG-48'), 'diametre').choix, [80, 100, 130]);
});

test('CFG-24 bois : diamètres et libellé inchangés ; CFG-32 (bûches ou granulés) : bornée seulement si le projet est un poêle à granulés', () => {
  const g24 = ajuste('CFG-24');
  assert.deepEqual(param(g24, 'diametre').choix, [80, 100, 130, 150, 180, 200]);
  assert.equal(troncon(g24, 'raccordement_sp').libelle, 'Raccordement simple paroi');
  assert.equal(g24.raccordement, 'simple_paroi');
  assert.deepEqual(param(ajuste('CFG-32'), 'diametre').choix, [80, 100, 130, 150, 180, 200]);
  assert.deepEqual(param(ajuste('CFG-32', { appareil: 'poele_cuisiniere', combustible: 'pellets' }), 'diametre').choix, [80, 100]);
  assert.equal(estPoeleAGranules(conf('CFG-32'), { appareil: 'foyer_insert', combustible: 'bois_buches' }), false);
});

test('une borne qui ne laisserait aucun diamètre n\'est pas appliquée', () => {
  assert.deepEqual(diametresProposes([150, 180], { concentrique: true, poeleGranules: true }), [150, 180]);
  assert.deepEqual(diametresProposes([80, 100, 130, 150], { concentrique: true, poeleGranules: false }), [80, 100, 130]);
});

test('coupe G1 concentrique : le conduit descend jusqu\'à la buse, sans tuyau simple paroi, cote « Raccordement concentrique »', () => {
  const cfg = buildFumisterieConfig(null);
  const r = { diametre: 80, finition: 'noir', hBuse: 1.05, hsp1: 2.5, epPl: 0.25, nbEtages: 1, hsp2: 2.5, hCombles: 1.4, pente: 35, epToit: 0.3, dFaitage: 1.6, angle: 30, decal: 0.4, hSortie: 1.6 };
  const geo = geometrieG1(r, cfg);
  const simple = construireScene('G1', geo, r);
  const coax = construireScene('G1', { ...geo, raccordConcentrique: true }, r);
  assert.ok(simple.formes.some((f) => f.ton === 'raccord'));
  assert.ok(!coax.formes.some((f) => f.ton === 'raccord'));
  const conduit = coax.formes.find((f) => f.ton === 'conduit');
  const basSimple = simple.formes.find((f) => f.ton === 'conduit').points[0][1];
  assert.ok(conduit.points[0][1] > basSimple, 'le conduit concentrique part plus bas (y écran plus grand)');
  assert.ok(coax.cotes.some((c) => c.libelle === 'Raccordement concentrique (calculé)'));
  assert.ok(simple.cotes.some((c) => c.libelle === 'Raccordement simple paroi (calculé)'));
  // L'information de surlongueur ne parle plus de tuyau émaillé.
  const al = controlesG1({ ...geo, raccordConcentrique: true, troncons: { ...geo.troncons, raccordement_sp: { ...geo.troncons.raccordement_sp, composition: { ...geo.troncons.raccordement_sp.composition, surlongueur: 120 } } } }, r, cfg, null);
  assert.ok(al.some((a) => a.code === 'surlongueur_raccordement') && !al.some((a) => a.code === 'surlongueur_emaillee'));
});
