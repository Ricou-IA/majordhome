// scripts/documents/reference-lot.test.mjs — amorçage de la référence commune (Invicta, Edilkamin) : validation et
// construction du lot, fidélité du fichier Edilkamin à l'inventaire du Drive, résolution des noms du parc de Mayer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  verifierLot, construireLotInvicta, lotDepuisFichier, lotDepuisFichierAlarmes, lotPourEnvoi, tranches, SOURCE_PARC,
} from './reference-lot.js';
import { cleNom, trouverCibles, indicesDuChemin } from '../../src/lib/documents/identification.js';

const ICI = new URL('.', import.meta.url);
const FICHIER = JSON.parse(readFileSync(new URL('data/reference-edilkamin.json', ICI), 'utf8'));
const INVENTAIRE = new Set(readFileSync(new URL('../../docs/references-documentaires/drive-edilkamin-inventaire.csv', ICI), 'utf8')
  .split(/\r?\n/).slice(1).map((l) => l.split(';')[0]).filter(Boolean));

const aliasPourRecherche = (lot) => lot.alias.map((a) => ({ nature: a.nature, cible: a.cible, texte_cle: cleNom(a.texte) }));

test('verifierLot : un lot vicié rend exactement trois erreurs', () => {
  const lot = {
    marques: [{ cle: 'edilkamin', libelle: 'Edilkamin', metiers: ['poele_granules'] }],
    modeles: [
      { cle: 'Edilkamin Blade', marque: 'edilkamin', libelle: 'Blade', metier: 'poele_granules' },
      { cle: 'edilkamin_vyda', marque: 'edilkamin', libelle: 'Vyda', metier: 'poele_granules', est_famille: true },
      { cle: 'edilkamin_vyda_bis', marque: 'edilkamin', libelle: 'Vyda bis', metier: 'poele_granules', est_famille: true },
    ],
    electroniques: [{ cle: 'the_mind', libelle: 'The Mind', fabricant: 'Edilkamin' }],
    liens_electroniques: [{ modele: 'edilkamin_inconnu', electronique: 'the_mind', source: 'x.pdf' }],
    alias: [
      { nature: 'modele', cible: 'edilkamin_vyda', texte: 'VYDA' },
      { nature: 'modele', cible: 'edilkamin_vyda_bis', texte: 'Vyda' },
    ],
  };
  const erreurs = verifierLot(lot);
  assert.equal(erreurs.length, 3, erreurs.join('\n'));
  assert.ok(erreurs.some((e) => e.includes('Edilkamin Blade')));
  assert.ok(erreurs.some((e) => e.includes('edilkamin_inconnu')));
  assert.ok(erreurs.some((e) => e.includes('vyda')));
});

test('verifierLot : une cible absente du lot mais connue de la référence passe', () => {
  const lot = { liens_electroniques: [{ modele: 'edilkamin_blade', electronique: 'the_mind', source: 'x.pdf' }] };
  assert.equal(verifierLot(lot).length, 2);
  assert.deepEqual(verifierLot(lot, { modeles: ['edilkamin_blade'], electroniques: ['the_mind'] }), []);
});

test('verifierLot : modèle sans marque connue, clé non préfixée, famille absente, clé en double', () => {
  const erreurs = verifierLot({
    marques: [{ cle: 'edilkamin', libelle: 'Edilkamin' }],
    modeles: [
      { cle: 'mcz_ego', marque: 'mcz', libelle: 'Ego', metier: 'poele_granules' },
      { cle: 'invicta_oxana', marque: 'edilkamin', libelle: 'Oxana', metier: 'poele_bois' },
      { cle: 'edilkamin_a', marque: 'edilkamin', libelle: 'A', metier: 'poele_bois', famille: 'edilkamin_absente' },
      { cle: 'edilkamin_a', marque: 'edilkamin', libelle: 'A', metier: 'poele_bois' },
    ],
  });
  assert.equal(erreurs.length, 4, erreurs.join('\n'));
});

test('le fichier Edilkamin est un lot valide', () => {
  const lot = lotDepuisFichier(FICHIER);
  assert.deepEqual(verifierLot(lot), []);
  assert.deepEqual(FICHIER.marques.find((m) => m.cle === 'edilkamin').metiers, ['poele_granules', 'poele_bois', 'thermo_poele_granules', 'thermo_poele_bois', 'chaudiere_bois']);
  assert.deepEqual(FICHIER.electroniques.map((e) => e.cle).sort(), ['hottoh', 'linx_lx', 'micronova', 'phoenix', 'the_mind']);
  assert.deepEqual(FICHIER.composants.map((c) => c.cle).sort(),
    ['radiocommande_asola', 'radiocommande_display', 'radiocommande_phoenix', 'radiocommande_the_mind']);
  for (const f of ['vyda', 'blade', 'cherie', 'laguna', 'windo', 'celia']) {
    const m = FICHIER.modeles.find((x) => x.cle === `edilkamin_${f}`);
    assert.ok(m && m.est_famille === true, `famille ${f}`);
  }
});

test('fichier Edilkamin : tout est attesté par un chemin de l\'inventaire', () => {
  for (const m of FICHIER.modeles) {
    assert.ok(Array.isArray(m.sources) && m.sources.length > 0, `${m.cle} sans source`);
    for (const s of m.sources) assert.ok(INVENTAIRE.has(s), `${m.cle} : ${s} absent de l'inventaire`);
  }
  for (const l of [...FICHIER.liens_electroniques, ...FICHIER.liens_composants]) {
    assert.ok(INVENTAIRE.has(l.source), `lien ${l.modele} : ${l.source} absent de l'inventaire`);
  }
  for (const a of FICHIER.alias) {
    if (a.source === SOURCE_PARC) continue;
    assert.ok(INVENTAIRE.has(a.source), `alias ${a.texte} : ${a.source} absent de l'inventaire`);
    const { textes } = indicesDuChemin(a.source);
    const k = cleNom(a.texte);
    assert.ok(textes.some((t) => ` ${t} `.includes(` ${k} `)), `alias ${a.texte} non lu dans ${a.source}`);
  }
});

/** Cibles que `trouverCibles` donne à un chemin de l'inventaire, avec tous les alias du fichier. */
const ALIAS_FICHIER = aliasPourRecherche(lotDepuisFichier(FICHIER));
function ciblesDuChemin(chemin) {
  const { textes, texteFichier } = indicesDuChemin(chemin);
  return trouverCibles(textes, ALIAS_FICHIER, texteFichier).map((c) => `${c.nature}|${c.cible}`);
}

test('fichier Edilkamin : chaque alias est prouvé par un fichier rattaché à SA cible (pas à une variante plus longue)', () => {
  for (const a of FICHIER.alias) {
    if (a.source === SOURCE_PARC) continue;
    assert.ok(ciblesDuChemin(a.source).includes(`${a.nature}|${a.cible}`), `alias ${a.texte} : ${a.source} ne mène pas à ${a.cible}`);
  }
});

test('fichier Edilkamin : chaque modèle est rattaché par au moins un document du Drive, cité dans ses sources', () => {
  const documents = [...INVENTAIRE].filter((c) => !c.startsWith('PHOTOS HD/') && !c.includes('_FIRMWARES'));
  const prouves = new Map();
  for (const c of documents) for (const k of ciblesDuChemin(c)) { if (!prouves.has(k)) prouves.set(k, new Set()); prouves.get(k).add(c); }
  for (const m of FICHIER.modeles.filter((x) => x.est_famille !== true)) {
    const chemins = prouves.get(`modele|${m.cle}`);
    assert.ok(chemins && chemins.size > 0, `${m.cle} : aucun document ne le rattache`);
    assert.ok(m.sources.some((s) => chemins.has(s)), `${m.cle} : ses sources ne citent aucun document qui le rattache`);
  }
});

test('fichier Edilkamin : deux modèles ne diffèrent jamais par un seul « _ » devant un chiffre (evia2 / evia_2)', () => {
  const vues = new Map();
  for (const m of FICHIER.modeles) {
    const k = m.cle.replace(/_(?=\d)/g, '');
    assert.ok(!vues.has(k), `${m.cle} et ${vues.get(k)}`);
    vues.set(k, m.cle);
  }
});

test('chaque nom saisi au parc Edilkamin de Mayer trouve sa cible', () => {
  const alias = aliasPourRecherche(lotDepuisFichier(FICHIER));
  const attendus = {
    'Kelly': 'edilkamin_kelly', 'KELLY 9kW': 'edilkamin_kelly', 'Tiny': 'edilkamin_tiny', 'ANIA': 'edilkamin_ania',
    'ANIA  2023': 'edilkamin_ania', 'Aris UP +': 'edilkamin_aris_up_plus', 'Bild AT': 'edilkamin_bild',
    'Blade': 'edilkamin_blade', 'BLADE': 'edilkamin_blade', 'Blade 2 H 18 up': 'edilkamin_blade2_h_18_up',
    'BLADE h 18': 'edilkamin_blade_h_18', 'Celia air tight c': 'edilkamin_celia_atc', 'Evia': 'edilkamin_evia',
    'IRIS+': 'edilkamin_iris_plus', 'Laguna p 18': 'edilkamin_laguna_p18', 'Laguna p12': 'edilkamin_laguna_p12',
    'Logo': 'edilkamin_logo', 'LOU': 'edilkamin_lou', 'Pellkamin 10': 'edilkamin_pellkamin_10',
    'Sirena': 'edilkamin_sirena', 'Rada air tight c': 'edilkamin_rada', 'VYDA': 'edilkamin_vyda', 'Story': 'edilkamin_story',
  };
  for (const [nom, cible] of Object.entries(attendus)) {
    const trouvees = trouverCibles([cleNom(nom)], alias).filter((c) => c.nature === 'modele');
    assert.deepEqual(trouvees.map((c) => c.cible), [cible], nom);
  }
  assert.deepEqual(trouverCibles([cleNom('Idroflexa')], alias), []);
});

test('construireLotInvicta : trois lignes → trois modèles avec releve_cle', () => {
  const lot = construireLotInvicta([
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'tyYFO8q732', model_name: 'OXANA', model_name_key: 'oxana', category: 'Poêles' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'abc123', model_name: 'NOLA ÉTANCHE 8KW', model_name_key: 'nolaetanche8kw', category: 'Granulés' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'Xyz9', model_name: '700 GV+', model_name_key: '700gv', category: 'Foyers' },
  ]);
  assert.deepEqual(lot.marques.map((m) => m.cle), ['invicta']);
  assert.deepEqual(lot.modeles.map((m) => [m.cle, m.releve_cle, m.metier]), [
    ['invicta_oxana', 'invicta:tyYFO8q732', 'poele_bois'],
    ['invicta_nola_etanche_8kw', 'invicta:abc123', 'poele_granules'],
    ['invicta_700_gv_plus', 'invicta:Xyz9', 'poele_bois'],
  ]);
  assert.deepEqual(lot.alias.map((a) => [a.cible, a.texte]), [
    ['invicta_oxana', 'OXANA'], ['invicta_nola_etanche_8kw', 'NOLA ÉTANCHE 8KW'], ['invicta_700_gv_plus', '700 GV+'],
  ]);
  assert.deepEqual(verifierLot(lot), []);
});

test('construireLotInvicta : un même relevé vu par deux entreprises ne compte qu\'une fois', () => {
  const l = { brand: 'INVICTA', brand_key: 'invicta', source_id: 's1', model_name: 'OXANA', category: 'Poêles' };
  const lot = construireLotInvicta([l, { ...l, brand: 'Invicta' }]);
  assert.equal(lot.modeles.length, 1);
  assert.equal(lot._rapport.doublons_releve, 1);
});

test('construireLotInvicta : deux identifiants de site pour un même nom → famille, variantes nommées par leur référence', () => {
  const lot = construireLotInvicta([
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'o2piPSkofX', reference: 'P601584', model_name: 'BALHAM', category: 'Poêles' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'y8JZbJWn7e', reference: 'P901584', model_name: 'BALHAM', category: 'Poêles' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'p1', reference: 'P615244', model_name: 'POW-WOW P', category: 'Poêles' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'p2', reference: 'P915244', model_name: 'POW WOW P', category: 'Poêles' },
  ]);
  assert.deepEqual(verifierLot(lot), []);
  const fam = lot.modeles.find((m) => m.cle === 'invicta_balham');
  assert.equal(fam.est_famille, true);
  assert.equal(fam.releve_cle, undefined);
  assert.deepEqual(lot.modeles.filter((m) => m.famille === 'invicta_balham').map((m) => [m.cle, m.libelle, m.releve_cle]), [
    ['invicta_balham_p601584', 'BALHAM (P601584)', 'invicta:o2piPSkofX'],
    ['invicta_balham_p901584', 'BALHAM (P901584)', 'invicta:y8JZbJWn7e'],
  ]);
  assert.deepEqual(lot.alias.filter((a) => a.cible === 'invicta_pow_wow_p').map((a) => a.texte), ['POW-WOW P']);
  assert.equal(lot._rapport.collisions.length, 2);
});

test('construireLotInvicta : référence absente ou partagée dans le groupe → identifiant du site', () => {
  const lot = construireLotInvicta([
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'rNJqZigZfi', reference: 'P628544', model_name: '800 PANO INVICTA', category: 'Foyers' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'TrDYIVfAwf', reference: 'P628544', model_name: '800 PANO INVICTA', category: 'Foyers' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'a1', reference: 'P600632', model_name: '700 ECO', category: 'Foyers' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'B2', reference: '', model_name: '700 ECO', category: 'Foyers' },
  ]);
  assert.deepEqual(verifierLot(lot), []);
  assert.deepEqual(lot.modeles.filter((m) => m.famille).map((m) => [m.cle, m.libelle]), [
    ['invicta_800_pano_invicta_rnjqzigzfi', '800 PANO INVICTA (P628544, rNJqZigZfi)'],
    ['invicta_800_pano_invicta_trdyivfawf', '800 PANO INVICTA (P628544, TrDYIVfAwf)'],
    ['invicta_700_eco_p600632', '700 ECO (P600632)'],
    ['invicta_700_eco_b2', '700 ECO (B2)'],
  ]);
});

test('construireLotInvicta : une ligne d\'une autre marque ou sans nom est écartée et comptée', () => {
  const lot = construireLotInvicta([
    { brand: 'DEVILLE', brand_key: 'deville', source_id: 'd1', model_name: 'C07', category: 'Poêles' },
    { brand: 'INVICTA', brand_key: 'invicta', source_id: 'v1', model_name: ' - ', category: 'Poêles' },
  ]);
  assert.equal(lot.modeles.length, 0);
  assert.equal(lot._rapport.ecartees.length, 2);
});

test('lotPourEnvoi : garde les seules clés du chargeur et retire les champs de relecture', () => {
  const envoi = lotPourEnvoi(lotDepuisFichier(FICHIER));
  assert.deepEqual(Object.keys(envoi).sort(),
    ['alarmes', 'alias', 'composants', 'electroniques', 'liens_composants', 'liens_electroniques', 'marques', 'modeles']);
  for (const m of envoi.modeles) {
    assert.equal(m.sources, undefined);
    assert.equal(m.metier_source, undefined);
  }
  for (const a of envoi.alias) assert.deepEqual(Object.keys(a).sort(), ['cible', 'nature', 'texte']);
});

test('tranches : 2 000 éléments au plus, marques puis familles puis variantes, liens et alias à la fin', () => {
  const modeles = [
    { cle: 'x_v1', marque: 'x', libelle: 'v1', metier: 'poele_bois', famille: 'x_f' },
    { cle: 'x_f', marque: 'x', libelle: 'f', metier: 'poele_bois', est_famille: true },
  ];
  for (let i = 0; i < 2500; i += 1) modeles.push({ cle: `x_m${i}`, marque: 'x', libelle: `m${i}`, metier: 'poele_bois' });
  const lot = {
    marques: [{ cle: 'x', libelle: 'X' }], modeles, electroniques: [{ cle: 'e', libelle: 'E', fabricant: 'F' }],
    liens_electroniques: [{ modele: 'x_v1', electronique: 'e', source: 's' }],
    alias: [{ nature: 'modele', cible: 'x_v1', texte: 'v1' }],
  };
  const t = tranches(lot, 2000);
  assert.equal(t.length, 2);
  for (const tr of t) assert.ok(Object.values(tr).reduce((n, v) => n + v.length, 0) <= 2000);
  assert.equal(t[0].marques[0].cle, 'x');
  assert.equal(t[0].modeles[0].cle, 'x_f');
  assert.ok(t[0].modeles.findIndex((m) => m.cle === 'x_v1') > 0);
  assert.equal(t[1].alias.length, 1);
  assert.equal(t[1].liens_electroniques.length, 1);
  const total = t.reduce((n, tr) => n + Object.values(tr).reduce((k, v) => k + v.length, 0), 0);
  assert.equal(total, 1 + 2502 + 1 + 1 + 1);
});

// ------------------------------------------------------------------------------------------------------ alarmes

const ALARMES_INVICTA = JSON.parse(readFileSync(new URL('data/reference-alarmes-invicta.json', ICI), 'utf8'));
const EDILKAMIN_CONNUES = { electroniques: FICHIER.electroniques.map((e) => e.cle) };

test('verifierLot : alarme à message acceptée ; code illisible, carte absente, doublon (carte, clé) refusés', () => {
  const lot = {
    electroniques: [{ cle: 'carte_x', libelle: 'Carte X', fabricant: 'X' }],
    alarmes: [
      { cle: 'carte_x_no_pellet', electronique: 'carte_x', code: 'NO PELLET', libelle: 'Manque de granulés' },
      { cle: 'carte_x_a5', electronique: 'carte_x', code: 'A05', libelle: 'A5' },
    ],
    alias: [{ nature: 'alarme', cible: 'carte_x_no_pellet', texte: 'ALARME NO PELLET' }],
  };
  assert.deepEqual(verifierLot(lot), []);
  const vicie = {
    ...lot,
    alarmes: [...lot.alarmes,
      { cle: 'carte_x_vide', electronique: 'carte_x', code: '...', libelle: 'Vide' },
      { cle: 'carte_y_kcc', electronique: 'carte_y', code: 'KCC', libelle: 'KCC' },
      { cle: 'carte_x_no_pellet_bis', electronique: 'carte_x', code: 'no pellet', libelle: 'Doublon' }],
  };
  const e = verifierLot(vicie);
  assert.equal(e.length, 3, e.join(' | '));
  assert.ok(e.some((x) => x.includes('carte_x_vide') && x.includes('code')));
  assert.ok(e.some((x) => x.includes('carte_y_kcc') && x.includes('carte_y')));
  assert.ok(e.some((x) => x.includes('en double')));
});

test("verifierLot : un même alias sur deux alarmes de cartes différentes n'est pas un doublon", () => {
  const lot = {
    electroniques: [{ cle: 'c1', libelle: 'C1', fabricant: 'F' }, { cle: 'c2', libelle: 'C2', fabricant: 'F' }],
    alarmes: [
      { cle: 'c1_a5', electronique: 'c1', code: 'AL5', libelle: 'Allumage' },
      { cle: 'c2_allum_rate', electronique: 'c2', code: 'ALLUM. RATÉ', libelle: 'Allumage' },
    ],
    alias: [{ nature: 'alarme', cible: 'c1_a5', texte: 'ALLUMAGE RATÉ' }, { nature: 'alarme', cible: 'c2_allum_rate', texte: 'ALLUMAGE RATÉ' }],
  };
  assert.deepEqual(verifierLot(lot), []);
});

test("lotDepuisFichierAlarmes : le fichier Invicta est un lot valide ; alias en ref_alias, champs de relecture retirés à l'envoi", () => {
  const lot = lotDepuisFichierAlarmes(ALARMES_INVICTA);
  assert.deepEqual(verifierLot(lot, EDILKAMIN_CONNUES), []);
  assert.equal(lot.alarmes.length, ALARMES_INVICTA.alarmes.length);
  assert.equal(lot.alias.length, ALARMES_INVICTA.alarmes.reduce((n, a) => n + a.alias.length, 0));
  assert.ok(lot.alias.every((a) => a.nature === 'alarme'));
  const envoi = lotPourEnvoi(lot);
  for (const a of envoi.alarmes) assert.deepEqual(Object.keys(a).sort(), ['cle', 'code', 'electronique', 'libelle']);
  for (const e of envoi.electroniques) assert.deepEqual(Object.keys(e).sort(), ['cle', 'fabricant', 'libelle']);
  const t = tranches(lot);
  assert.equal(t.length, 1);
  assert.deepEqual(Object.keys(t[0]), ['electroniques', 'alarmes', 'alias'].filter((k) => t[0][k]));
});
