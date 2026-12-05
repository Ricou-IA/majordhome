// scripts/documents/reference-alarmes.test.mjs — format des deux fichiers d'amorçage de la tranche 3 (enrichissement) :
// les alarmes Invicta (data/reference-alarmes-invicta.json) et le brouillon des concepts du poêle
// (data/reference-concepts-poele.json). Aucun des deux n'est chargé par ce plan : Eric les relit d'abord.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleAlarme, cleCode, cleNom, messageDeCleAlarme } from '../../src/lib/documents/identification.js';
import { SYNONYMES_METIER } from '../../src/lib/documents/motsCles.js';

const ICI = new URL('.', import.meta.url);
const lire = (nom) => JSON.parse(readFileSync(new URL(`data/${nom}`, ICI), 'utf8'));
const ALARMES = lire('reference-alarmes-invicta.json');
const CONCEPTS = lire('reference-concepts-poele.json');
const EDILKAMIN = lire('reference-edilkamin.json');

const FORMAT_CLE = /^[a-z0-9_]+$/;
const FAMILLES = ['sujet', 'geste', 'symptome'];

/** Racines d'un texte, comme accrochesQuestion.js : sans accent, découpe sur tout ce qui n'est ni lettre ni chiffre. */
const racines = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[’']/g, ' ').split(/[^a-z0-9]+/).filter(Boolean).map((m) => m.replace(/(?:s|x)$/, ''));
/** Le texte `mot` figure-t-il dans `mots` (racines à la suite et dans l'ordre) ? */
const contient = (mots, mot) => {
  const r = racines(mot);
  return mots.some((m) => {
    const q = racines(m);
    for (let i = 0; i + r.length <= q.length; i += 1) if (r.every((x, j) => q[i + j] === x)) return true;
    return false;
  });
};

// ------------------------------------------------------------------------------------------------------ alarmes

test('alarmes : fichier non vide, marqué à relire', () => {
  assert.ok(Array.isArray(ALARMES.alarmes) && ALARMES.alarmes.length > 0);
  assert.equal(ALARMES.valide_par_eric, false);
});

/** Suffixe de la clé d'une alarme : sa clé `cleAlarme` en minuscules, sans le préfixe d'un message, espaces en « _ ». */
const suffixe = (code) => (messageDeCleAlarme(cleAlarme(code)) || cleAlarme(code).toLowerCase()).replace(/ /g, '_');

test('alarmes : électronique non vide, code lisible par cleAlarme (code ou message), clé = carte + clé de l’alarme', () => {
  for (const a of ALARMES.alarmes) {
    assert.ok(typeof a.electronique === 'string' && a.electronique.trim() !== '', `${a.cle} sans électronique`);
    assert.notEqual(cleAlarme(a.code), '', `${a.cle} : code illisible « ${a.code} »`);
    assert.match(a.cle, FORMAT_CLE, `clé hors format « ${a.cle} »`);
    assert.match(a.electronique, FORMAT_CLE, `électronique hors format « ${a.electronique} »`);
    assert.equal(a.cle, `${a.electronique}_${suffixe(a.code)}`, `clé de ${a.code}`);
    assert.ok(typeof a.libelle === 'string' && a.libelle.trim() !== '', `${a.cle} sans libellé`);
    assert.ok(typeof a.source === 'string' && a.source.trim() !== '', `${a.cle} sans source`);
  }
});

test('alarmes : (électronique, cleAlarme(code)) unique, clé unique', () => {
  const vues = new Set();
  const cles = new Set();
  for (const a of ALARMES.alarmes) {
    const k = `${a.electronique}|${cleAlarme(a.code)}`;
    assert.ok(!vues.has(k), `alarme en double ${k}`);
    vues.add(k);
    assert.ok(!cles.has(a.cle), `clé en double ${a.cle}`);
    cles.add(a.cle);
  }
});

test('alarmes : chaque carte est dans la référence (Edilkamin) ou déclarée « à vérifier » dans le fichier', () => {
  const connues = new Set(EDILKAMIN.electroniques.map((e) => e.cle));
  const declarees = new Map((ALARMES.electroniques ?? []).map((e) => [e.cle, e]));
  for (const [cle, e] of declarees) {
    assert.match(cle, FORMAT_CLE);
    assert.ok(!connues.has(cle), `${cle} est déjà dans la référence Edilkamin : ne pas la redéclarer`);
    assert.ok(typeof e.libelle === 'string' && e.libelle.trim() !== '' && typeof e.fabricant === 'string' && e.fabricant.trim() !== '');
    assert.equal(e.a_verifier, true, `${cle} doit être marquée à vérifier`);
  }
  for (const a of ALARMES.alarmes) {
    assert.ok(connues.has(a.electronique) || declarees.has(a.electronique), `${a.cle} : carte inconnue « ${a.electronique} »`);
  }
});

test('alarmes : alias lisibles, jamais le même texte sur deux alarmes d\'une même carte', () => {
  const parCarte = new Map();
  for (const a of ALARMES.alarmes) {
    assert.ok(Array.isArray(a.alias), `${a.cle} : alias[] attendu`);
    for (const t of a.alias) {
      const k = cleNom(t);
      assert.notEqual(k, '', `${a.cle} : alias vide`);
      const cle = `${a.electronique}|${k}`;
      assert.ok(!parCarte.has(cle) || parCarte.get(cle) === a.cle, `alias « ${t} » sur ${parCarte.get(cle)} et ${a.cle}`);
      parCarte.set(cle, a.cle);
    }
  }
});

// ----------------------------------------------------------------------------------------------------- concepts

test('concepts : brouillon marqué non validé', () => {
  assert.equal(CONCEPTS.valide_par_eric, false);
  assert.ok(Array.isArray(CONCEPTS.concepts) && CONCEPTS.concepts.length > 0);
});

test('concepts : clé, métier, famille, libellé, mots', () => {
  const cles = new Set();
  for (const c of CONCEPTS.concepts) {
    assert.match(c.cle, FORMAT_CLE, `clé hors format « ${c.cle} »`);
    assert.ok(!cles.has(c.cle), `clé en double ${c.cle}`);
    cles.add(c.cle);
    assert.match(c.metier, FORMAT_CLE, `${c.cle} : métier hors format`);
    assert.ok(FAMILLES.includes(c.famille_concept), `${c.cle} : famille « ${c.famille_concept} »`);
    assert.ok(typeof c.libelle === 'string' && c.libelle.trim() !== '', `${c.cle} sans libellé`);
    assert.ok(Array.isArray(c.mots) && c.mots.length > 0, `${c.cle} sans mots`);
    for (const m of c.mots) assert.ok(typeof m === 'string' && racines(m).length > 0, `${c.cle} : mot vide`);
  }
  for (const c of CONCEPTS.concepts) {
    if (c.parent == null) continue;
    const p = CONCEPTS.concepts.find((x) => x.cle === c.parent);
    assert.ok(p, `${c.cle} : parent absent « ${c.parent} »`);
    assert.equal(p.metier, c.metier, `${c.cle} : parent d'un autre métier`);
  }
});

test('concepts : « hydraulique » pour les deux thermo-poêles', () => {
  for (const metier of ['thermo_poele_granules', 'thermo_poele_bois']) {
    assert.ok(CONCEPTS.concepts.some((c) => c.metier === metier && contient(c.mots, 'hydraulique')), metier);
  }
});

test('concepts : aucun ne recopie un groupe entier de SYNONYMES_METIER', () => {
  for (const c of CONCEPTS.concepts) {
    for (const groupe of SYNONYMES_METIER) {
      assert.ok(!groupe.every((m) => contient(c.mots, m)), `${c.cle} recopie le groupe ${groupe.join(' / ')}`);
    }
  }
});

test('héritages : clés au format, attendus présents, aucun cycle', () => {
  const h = CONCEPTS.metier_heritages;
  assert.ok(Array.isArray(h));
  for (const x of h) {
    assert.match(x.metier, FORMAT_CLE);
    assert.match(x.herite_de, FORMAT_CLE);
    assert.notEqual(x.metier, x.herite_de);
  }
  const a = (m, d) => h.some((x) => x.metier === m && x.herite_de === d);
  assert.ok(a('thermo_poele_granules', 'poele_granules'));
  assert.ok(a('thermo_poele_bois', 'poele_bois'));
  const suivants = new Map();
  for (const x of h) suivants.set(x.metier, [...(suivants.get(x.metier) ?? []), x.herite_de]);
  for (const depart of suivants.keys()) {
    const vus = new Set();
    const pile = [...suivants.get(depart)];
    while (pile.length) {
      const m = pile.pop();
      assert.notEqual(m, depart, `cycle d'héritage depuis ${depart}`);
      if (vus.has(m)) continue;
      vus.add(m);
      pile.push(...(suivants.get(m) ?? []));
    }
  }
});

test('alarmes Invicta à message : les seize messages des guides, sans code, sous la carte invicta_granules à vérifier', () => {
  const messages = ALARMES.alarmes.filter((a) => a.electronique === 'invicta_granules');
  assert.deepEqual(messages.map((a) => a.code), ['NO PELLET', 'ALLUM. RATÉ', 'FLAMME IRR.', 'TFUM. ELEV.', 'THERMOSTAT', 'PRESSOSTAT',
    'REC DEP', 'MOT. FUMEES', 'LINK DOWN', 'S. FUMEES', 'SONDE AMB', 'KCC', 'SPEED UP', 'STATUS XX', 'DEBLOCAGE', 'CORRUPTED MEMORY']);
  for (const a of messages) {
    assert.equal(cleCode(a.code), '', `${a.code} se lirait comme un code`);
    assert.ok(cleAlarme(a.code).startsWith('MSG:'), a.code);
    assert.match(a.source, /Guide des alarmes|Menu Installateur/, `${a.cle} : source`);
  }
  const carte = (ALARMES.electroniques ?? []).find((e) => e.cle === 'invicta_granules');
  assert.ok(carte && carte.a_verifier === true && carte.fabricant === 'Invicta');
  // plus rien d'écarté faute de code
  assert.ok(!(ALARMES._ecartees ?? []).some((x) => x.includes('cleCode exige')));
});
