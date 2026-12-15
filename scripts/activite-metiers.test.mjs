import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  METIERS, etatMetier, basculerFamille, planMiseAuParc, planRetraitDuParc, ajoutsHorsCatalogue,
  codeDepuisLibelle, metiersAjoutes, metierLibre, avecFamille, elementsDuMetier, nomDuMetier,
} from '../src/lib/activite/metiers.js';
import { DEFAULT_FAMILLES } from '../src/lib/devisConfig.js';
import { CERTIFICATE_PROFILES } from '../src/lib/equipmentReferential.js';
import { GABARITS_RECEPTION } from '../src/lib/pvPoints.js';

const metier = (key) => METIERS.find((m) => m.key === key);

test('le catalogue couvre chaque type de projet proposé, une fois', () => {
  const familles = METIERS.map((m) => m.famille).filter(Boolean);
  assert.equal(new Set(familles).size, familles.length);
  assert.deepEqual([...familles].sort(), DEFAULT_FAMILLES.map((f) => f.key).sort());
});

test('le catalogue ne cite que des gabarits connus, des codes valides et pas deux fois le même type', () => {
  const profils = new Set(CERTIFICATE_PROFILES.map((p) => p.value));
  const codesTypes = [];
  for (const m of METIERS) {
    assert.equal(Boolean(m.categorie), Boolean(m.type), m.key);
    if (!m.type) continue;
    assert.ok(profils.has(m.categorie.certificate_profile), m.key);
    assert.ok(GABARITS_RECEPTION.includes(m.type.reception_profile), m.key);
    assert.match(m.categorie.code, /^[a-z0-9_]+$/);
    assert.match(m.type.code, /^[a-z0-9_]+$/);
    codesTypes.push(m.type.code, ...(m.type.alias || []));
  }
  assert.equal(new Set(codesTypes).size, codesTypes.length);
});

test('une entreprise neuve : rien de coché, tout est à créer', () => {
  const r = { familles: [{ key: 'autre', actif: true }], categories: [], types: [] };
  assert.deepEqual(etatMetier(metier('poele_granules'), r), { projet: false, parc: false });
  assert.deepEqual(etatMetier(metier('batterie'), r), { projet: false, parc: null });
  assert.deepEqual(etatMetier(metier('chaudiere_bois'), r), { projet: null, parc: false });
  const plan = planMiseAuParc(metier('poele_granules'), r);
  assert.equal(plan.categorie.action, 'creer');
  assert.equal(plan.categorie.payload.code, 'poele');
  assert.equal(plan.type.action, 'creer');
  assert.equal(plan.type.payload.category_id, null);
});

test('un référentiel existant est reconnu par ses codes, sans rien recréer', () => {
  const categories = [{ id: 'c1', code: 'poele', is_active: true, sort_order: 3 }];
  const types = [{ id: 't1', code: 'poele_granules_elec', category_id: 'c1', is_active: true, sort_order: 7 }];
  const r = { familles: [], categories, types };
  assert.equal(etatMetier(metier('poele_granules'), r).parc, true);
  const plan = planMiseAuParc(metier('poele_granules'), r);
  assert.equal(plan.categorie.action, 'rien');
  assert.equal(plan.type.action, 'rien');
  // Le poêle à bois partage la catégorie : seul son type est créé, dans la catégorie existante, rangé en fin.
  const bois = planMiseAuParc(metier('poele_bois'), r);
  assert.equal(bois.categorie.action, 'rien');
  assert.equal(bois.type.action, 'creer');
  assert.equal(bois.type.payload.category_id, 'c1');
  assert.equal(bois.type.payload.sort_order, 8);
});

test('un type actif dans une catégorie inactive n’est pas au parc, et la remise au parc réactive la catégorie', () => {
  const categories = [{ id: 'c1', code: 'pac_air_air', is_active: false }];
  const types = [{ id: 't1', code: 'pac_air_air', category_id: 'c1', is_active: true }];
  const r = { familles: [], categories, types };
  assert.equal(etatMetier(metier('climatisation'), r).parc, false);
  const plan = planMiseAuParc(metier('climatisation'), r);
  assert.equal(plan.categorie.action, 'reactiver');
  assert.equal(plan.type.action, 'rien');
});

test('retirer du parc désactive les types, et la catégorie seulement si plus rien n’y est actif', () => {
  const categories = [{ id: 'c1', code: 'poele', is_active: true }];
  const types = [
    { id: 't1', code: 'poele_granules', category_id: 'c1', is_active: true },
    { id: 't2', code: 'poele_bois', category_id: 'c1', is_active: true },
  ];
  assert.deepEqual(planRetraitDuParc(metier('poele_granules'), { categories, types }), { types: ['t1'], categories: [] });
  const seul = [{ ...types[0] }, { ...types[1], is_active: false }];
  assert.deepEqual(planRetraitDuParc(metier('poele_granules'), { categories, types: seul }), { types: ['t1'], categories: ['c1'] });
});

test('basculer un type de projet ne touche que lui', () => {
  const f = [{ key: 'vmc', actif: false }, { key: 'autre', actif: true }];
  assert.deepEqual(basculerFamille(f, 'vmc', true), [{ key: 'vmc', actif: true }, { key: 'autre', actif: true }]);
});

test('les ajouts de l’entreprise hors catalogue sont listés à part', () => {
  const r = ajoutsHorsCatalogue({
    familles: [{ key: 'vmc' }, { key: 'libre_1', label: 'Isolation' }],
    types: [{ code: 'poele_hydro' }, { code: 'gainable' }],
  });
  assert.deepEqual(r.familles.map((f) => f.key), ['libre_1']);
  assert.deepEqual(r.types.map((t) => t.code), ['poele_hydro']);
});

test('le code se calcule depuis le libellé, sans accent, et reste libre', () => {
  assert.equal(codeDepuisLibelle('Cheminée Ouverte'), 'cheminee_ouverte');
  assert.equal(codeDepuisLibelle('  PAC air / eau  '), 'pac_air_eau');
  assert.equal(codeDepuisLibelle('Poêle', ['poele', 'poele_2']), 'poele_3');
  assert.equal(codeDepuisLibelle(' ?! '), '');
  assert.match(codeDepuisLibelle('Ballon 300 L'), /^[a-z0-9_]+$/);
});

test('la cheminée ouverte est au catalogue et reconnaît un type déjà créé à la main', () => {
  const categories = [{ id: 'c1', code: 'cheminee_ouverte', is_active: true }];
  const types = [{ id: 't1', code: 'cheminee', category_id: 'c1', is_active: true }];
  assert.equal(etatMetier(metier('cheminee_ouverte'), { familles: [], categories, types }).parc, true);
  assert.deepEqual(ajoutsHorsCatalogue({ familles: [], types }).types, []);
});

test('un métier créé d’un nom : catégorie, type et type de projet au même code', () => {
  const r = { familles: [{ key: 'autre', label: 'Autre', actif: true }], categories: [], types: [] };
  const { metier: m, erreur } = metierLibre('  Conduit   inox ', r);
  assert.equal(erreur, null);
  assert.equal(m.label, 'Conduit inox');
  assert.equal(m.famille, 'conduit_inox');
  const plan = planMiseAuParc(m, r);
  assert.equal(plan.categorie.payload.code, 'conduit_inox');
  assert.equal(plan.categorie.payload.certificate_profile, 'generique');
  assert.equal(plan.type.payload.code, 'conduit_inox');
  assert.equal(plan.type.payload.reception_profile, 'generique');
});

test('un nom déjà porté par une ligne est refusé, catalogue ou ajout', () => {
  const categories = [{ id: 'c1', code: 'poele', label: 'Poêle', is_active: true }];
  const types = [{ id: 't1', code: 'poele_hydro', label: 'Poêle hydro', category_id: 'c1', is_active: true }];
  const r = { familles: [], categories, types };
  assert.match(metierLibre('vmc', r).erreur, /VMC/);
  assert.match(metierLibre('Poêle Hydro', r).erreur, /Poêle hydro/);
  assert.match(metierLibre('  ', r).erreur, /nom/);
});

test('les ajouts de l’entreprise deviennent des lignes de la grille, cochables comme le catalogue', () => {
  const categories = [{ id: 'c1', code: 'poele', label: 'Poêle', certificate_profile: 'combustion_bois', default_vat_rate: 5.5, is_active: true }];
  const types = [
    { id: 't1', code: 'poele_hydro', label: 'Poêle hydro', category_id: 'c1', is_active: true, reception_profile: 'generique' },
    { id: 't2', code: 'isolation', label: 'Isolation', category_id: 'c1', is_active: false, reception_profile: 'generique' },
  ];
  const familles = [{ key: 'vmc', label: 'VMC', actif: true }, { key: 'isolation', label: 'Isolation', actif: true }, { key: 'libre_1', label: 'Plomberie', actif: false }];
  const r = { familles, categories, types };
  const lignes = metiersAjoutes(r);
  assert.deepEqual(lignes.map((l) => l.label), ['Poêle hydro', 'Isolation', 'Plomberie']);
  // Type seul : au parc, type de projet à créer d'une coche.
  assert.deepEqual(etatMetier(lignes[0], r), { projet: false, parc: true });
  assert.equal(lignes[0].famille, 'poele_hydro');
  // Type et type de projet du même nom : une seule ligne.
  assert.deepEqual(etatMetier(lignes[1], r), { projet: true, parc: false });
  assert.equal(planMiseAuParc(lignes[1], r).type.action, 'reactiver');
  // Type de projet seul : le parc se crée d'une coche, au code du libellé.
  assert.deepEqual(etatMetier(lignes[2], r), { projet: false, parc: false });
  assert.equal(planMiseAuParc(lignes[2], r).type.payload.code, 'plomberie');
  // Retirer du parc : même règle que le catalogue.
  assert.deepEqual(planRetraitDuParc(lignes[0], r), { types: ['t1'], categories: ['c1'] });
});

test('un type dont le code est un type de projet proposé ne pilote pas ce type de projet', () => {
  const categories = [{ id: 'c1', code: 'divers', label: 'Divers', is_active: true }];
  const types = [{ id: 't1', code: 'entretien', label: 'Entretien divers', category_id: 'c1', is_active: true }];
  const [ligne] = metiersAjoutes({ familles: [{ key: 'entretien', label: 'Entretien / ramonage', actif: true }], categories, types });
  assert.equal(ligne.famille, null);
});

test('cocher « Projets et devis » sur un ajout crée le type de projet, le décocher le masque', () => {
  const m = { famille: 'conduit_inox', label: 'Conduit inox' };
  const base = [{ key: 'autre', label: 'Autre', actif: true }];
  assert.equal(avecFamille(base, m, false), base);
  const avec = avecFamille(base, m, true);
  assert.equal(avec.length, 2);
  assert.equal(avec[1].key, 'conduit_inox');
  assert.equal(avec[1].label, 'Conduit inox');
  assert.equal(avec[1].actif, true);
  assert.ok(avec[1].chapitres.length > 0);
  assert.equal(avecFamille(avec, m, false)[1].actif, false);
});

test('supprimer ou renommer un ajout ne touche jamais une catégorie partagée ou d’un autre nom', () => {
  const categories = [{ id: 'c1', code: 'poele', label: 'Poêle' }, { id: 'c2', code: 'conduit_inox', label: 'Conduit inox' }];
  const types = [
    { id: 't1', code: 'poele_hydro', label: 'Poêle hydro', category_id: 'c1' },
    { id: 't2', code: 'conduit_inox', label: 'Conduit inox', category_id: 'c2' },
  ];
  const familles = [{ key: 'conduit_inox', label: 'Conduit inox', actif: true }, { key: 'libre', label: 'Plomberie', actif: true }];
  const r = { familles, categories, types };
  const ligne = (label, ref = r) => metiersAjoutes(ref).find((m) => m.label === label);
  assert.deepEqual(elementsDuMetier(ligne('Poêle hydro'), r), { typeId: 't1', categorieId: null, famille: null });
  assert.deepEqual(elementsDuMetier(ligne('Conduit inox'), r), { typeId: 't2', categorieId: 'c2', famille: 'conduit_inox' });
  assert.deepEqual(elementsDuMetier(ligne('Plomberie'), r), { typeId: null, categorieId: null, famille: 'libre' });
  const partagee = { ...r, types: [...types, { id: 't3', code: 'autre_conduit', label: 'Autre conduit', category_id: 'c2' }] };
  assert.equal(elementsDuMetier(ligne('Conduit inox', partagee), partagee).categorieId, null);
});

test('renommer : la ligne peut corriger son propre nom, pas prendre celui d’une autre', () => {
  const categories = [{ id: 'c1', code: 'poele', label: 'Poêle' }];
  const types = [{ id: 't1', code: 'poele_hydro', label: 'Poele hydro', category_id: 'c1' }];
  const r = { familles: [], categories, types };
  const [m] = metiersAjoutes(r);
  assert.deepEqual(nomDuMetier(m, ' Poêle  Hydro ', r), { label: 'Poêle Hydro', erreur: null });
  assert.match(nomDuMetier(m, 'vmc', r).erreur, /VMC/);
  assert.match(nomDuMetier(m, ' ', r).erreur, /nom/);
});
