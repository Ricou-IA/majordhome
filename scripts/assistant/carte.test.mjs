// Tests de la carte de la base et de l'inventaire de la dette (src/lib/assistant/carte.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEUIL_VALEURS, colonneSensible, vueRetenue, construireCarte, texteDeLaCarte, inventaireDette, texteDette, ecartsDeCarte,
} from '../../src/lib/assistant/carte.js';

const JEU = {
  date: '2026-12-04',
  vues: [
    { nom: 'majordhome_clients', description: 'Clients', portee: 'entreprise', org: 'core', lignes: 200 },
    { nom: 'majordhome_equipments', description: '', portee: 'toute_la_base', org: null, lignes: 50 },
    { nom: 'majordhome_vide', description: 'Rien dedans', portee: 'entreprise', org: 'majordhome', lignes: 0 },
  ],
  colonnes: [
    { vue: 'majordhome_clients', nom: 'id', type: 'uuid', description: '' },
    { vue: 'majordhome_clients', nom: 'org_id', type: 'uuid', description: '' },
    { vue: 'majordhome_clients', nom: 'display_name', type: 'text', description: 'Nom affiché' },
    { vue: 'majordhome_clients', nom: 'client_category', type: 'text', description: '' },
    { vue: 'majordhome_clients', nom: 'housing_type', type: 'text', description: '' },
    { vue: 'majordhome_clients', nom: 'city', type: 'text', description: '' },
    { vue: 'majordhome_clients', nom: 'construction_year', type: 'integer', description: '' },
    { vue: 'majordhome_equipments', nom: 'id', type: 'uuid', description: '' },
    { vue: 'majordhome_equipments', nom: 'project_id', type: 'uuid', description: '' },
    { vue: 'majordhome_equipments', nom: 'brand', type: 'text', description: '' },
    { vue: 'majordhome_equipments', nom: 'status', type: 'USER-DEFINED', description: '' },
    { vue: 'majordhome_vide', nom: 'id', type: 'uuid', description: '' },
  ],
  remplissage: {
    'majordhome_clients.id': { remplies: 200, distinctes: null },
    'majordhome_clients.org_id': { remplies: 200, distinctes: 1 },
    'majordhome_clients.display_name': { remplies: 200, distinctes: null },
    'majordhome_clients.client_category': { remplies: 200, distinctes: 3 },
    'majordhome_clients.housing_type': { remplies: 24, distinctes: 2 },
    'majordhome_clients.city': { remplies: 199, distinctes: null },
    'majordhome_clients.construction_year': { remplies: 0, distinctes: 0 },
    'majordhome_equipments.id': { remplies: 50, distinctes: null },
    'majordhome_equipments.project_id': { remplies: 50, distinctes: null },
    'majordhome_equipments.brand': { remplies: 50, distinctes: 25 },
    'majordhome_equipments.status': { remplies: 50, distinctes: 1 },
  },
  valeurs: {
    'majordhome_clients.client_category': ['particulier', 'entreprise', 'collectivite'],
    'majordhome_clients.housing_type': ['maison', 'appartement'],
    'majordhome_clients.display_name': ['DUPONT Jean', 'MARTIN Paul', 'DURAND Luc'],
    'majordhome_clients.city': ['Albi', 'Gaillac'],
    'majordhome_equipments.brand': Array.from({ length: 25 }, (_, i) => `Marque ${i}`),
    'majordhome_equipments.status': ['active'],
  },
  liens: { 'majordhome_equipments.project_id': 'majordhome_clients.project_id' },
};

test('colonneSensible : noms de personne, coordonnées, textes libres, types composés', () => {
  for (const [nom, type] of [['client_name', 'text'], ['email', 'text'], ['settings', 'jsonb'], ['display_name', 'text'], ['phone_secondary', 'text'],
    ['city', 'text'], ['postal_code', 'text'], ['internal_notes', 'text'], ['latitude', 'numeric'], ['tags', 'ARRAY'], ['signature_url', 'text'],
    ['contract_pdf_path', 'text'], ['cancellation_reason', 'text'], ['subject', 'text'], ['client_first_name', 'text'], ['raison', 'text'],
    ['telephone', 'text'], ['commentaire', 'text'], ['metadata', 'json'], ['pin_hash', 'bytea'],
    // relevé à la relecture de la première carte (2026-12-04) : texte libre ou nom de personne
    ['company_contact', 'text'], ['validee_par', 'text'], ['created_by', 'text'], ['recommandations', 'text'], ['reserves_nature', 'text'],
    ['work_performed', 'text'], ['demande', 'text'], ['existing_observations', 'text'], ['next_action', 'text'], ['order_number', 'text']]) {
    assert.equal(colonneSensible(nom, type), true, nom);
  }
  for (const [nom, type] of [['status', 'text'], ['brand', 'text'], ['installation_type', 'text'], ['column_key', 'text'], ['appointment_type', 'text'],
    ['source_name', 'text'], ['status_label', 'text'], ['workflow_status', 'text'], ['housing_type', 'text'], ['template_key', 'text'],
    ['parts_order_status', 'text'], ['equipment_order_status', 'text'], ['activity_type', 'text'], ['sync_action', 'text']]) {
    assert.equal(colonneSensible(nom, type), false, nom);
  }
});

test('vueRetenue : vues d’écriture, doublons et module provisoire écartés', () => {
  assert.equal(vueRetenue('majordhome_pricing_rates_write'), false);
  assert.equal(vueRetenue('majordhome_clients_all'), false);
  assert.equal(vueRetenue('majordhome_chantier_gaillac_taches'), false);
  assert.equal(vueRetenue('majordhome_assistant_questions'), false, 'la mémoire de l’assistant n’est pas une donnée métier');
  assert.equal(vueRetenue('majordhome_documents_questions'), false, 'les questions posées à la documentation non plus');
  for (const v of ['organizations', 'apps', 'admin_users_stats', 'majordhome_organizations']) assert.equal(vueRetenue(v), false, `${v} : elle nomme les autres entreprises`);
  assert.equal(vueRetenue('majordhome_clients'), true);
  assert.equal(vueRetenue('profiles'), true);
  // Lecture unique des devis (20261206_1) : un « _all » qui n'est pas un doublon, la note de l'assistant y renvoie.
  assert.equal(vueRetenue('majordhome_quotes_all'), true);
  assert.equal(vueRetenue('majordhome_quote_lines_all'), true);
});

test('construireCarte : remplissage, jamais remplie, valeur unique, valeurs, liens', () => {
  const carte = construireCarte(JEU);
  assert.equal(carte.date, '2026-12-04');
  assert.equal(carte.vues.length, 3);
  const clients = carte.vues.find((v) => v.nom === 'majordhome_clients');
  assert.equal(clients.org, 'core');
  const col = (v, n) => carte.vues.find((x) => x.nom === v).colonnes.find((c) => c.nom === n);
  assert.deepEqual(col('majordhome_clients', 'client_category').valeurs, ['particulier', 'entreprise', 'collectivite']);
  assert.equal(col('majordhome_clients', 'housing_type').remplissage, 0.12);
  assert.equal(col('majordhome_clients', 'construction_year').jamaisRemplie, true);
  assert.equal(col('majordhome_clients', 'construction_year').remplissage, 0);
  assert.equal(col('majordhome_clients', 'display_name').valeurs, null, 'colonne sensible : jamais de valeurs');
  assert.equal(col('majordhome_clients', 'city').valeurs, null, 'colonne sensible : jamais de valeurs');
  assert.equal(col('majordhome_equipments', 'brand').valeurs, null, `plus de ${SEUIL_VALEURS} valeurs : pas de liste`);
  assert.equal(col('majordhome_equipments', 'status').valeurUnique, true);
  assert.equal(col('majordhome_equipments', 'status').valeur, 'active');
  assert.equal(col('majordhome_equipments', 'status').valeurs, null, 'une seule valeur : pas de liste');
  assert.equal(col('majordhome_clients', 'org_id').valeurUnique, false, 'un identifiant n’est pas une « valeur unique »');
  assert.equal(col('majordhome_equipments', 'project_id').vers, 'majordhome_clients.project_id');
  assert.equal(col('majordhome_vide', 'id').remplissage, null);
  assert.equal(col('majordhome_vide', 'id').jamaisRemplie, false, 'vue vide : on ne sait rien de la colonne');
});

test('construireCarte : une liste qui contient une adresse e-mail, un téléphone ou un long texte est écartée', () => {
  const jeu = structuredClone(JEU);
  jeu.valeurs['majordhome_clients.client_category'] = ['particulier', 'jean@exemple.fr'];
  jeu.valeurs['majordhome_clients.housing_type'] = ['maison', '06 12 34 56 78'];
  const carte = construireCarte(jeu);
  const col = (n) => carte.vues[0].colonnes.find((c) => c.nom === n);
  assert.equal(col('client_category').valeurs, null);
  assert.equal(col('housing_type').valeurs, null);
  jeu.valeurs['majordhome_clients.housing_type'] = ['maison', 'x'.repeat(61)];
  assert.equal(construireCarte(jeu).vues[0].colonnes.find((c) => c.nom === 'housing_type').valeurs, null);
});

test('texteDeLaCarte : une ligne par vue et par colonne, mentions utiles, aucune valeur sensible', () => {
  const texte = texteDeLaCarte(construireCarte(JEU));
  assert.ok(texte.includes('public.majordhome_clients — Clients (200 lignes)'));
  assert.ok(texte.includes('org_id = identifiant « core »'));
  assert.ok(/construction_year integer .*jamais remplie/.test(texte));
  assert.ok(/housing_type text .*rempli à 12 %/.test(texte));
  assert.ok(texte.includes('valeurs : particulier, entreprise, collectivite'));
  assert.ok(texte.includes('→ majordhome_clients.project_id'));
  assert.ok(!/client_category text .*rempli à/.test(texte), 'une colonne pleine ne porte pas de taux');
  assert.ok(!/city text .*rempli à/.test(texte), '99 % et plus : pas de taux');
  assert.ok(texte.includes('mesuré sur toute la base'));
  for (const sensible of ['DUPONT', 'MARTIN', 'Albi', 'Gaillac']) assert.ok(!texte.includes(sensible), sensible);
  assert.ok(texte.includes('majordhome_vide'), 'la vue vide est citée');
  assert.ok(!texte.includes('public.majordhome_vide —'), 'mais sans ses colonnes');
});

test('inventaireDette et texteDette : colonnes jamais remplies, valeurs uniques, vues vides', () => {
  const inv = inventaireDette(construireCarte(JEU));
  assert.deepEqual(inv.jamaisRemplies, [{ vue: 'majordhome_clients', colonne: 'construction_year' }]);
  assert.deepEqual(inv.valeurUnique, [{ vue: 'majordhome_equipments', colonne: 'status', valeur: 'active' }]);
  assert.deepEqual(inv.vuesVides, ['majordhome_vide']);
  const md = texteDette(inv, '2026-12-04');
  assert.ok(md.startsWith('# '));
  assert.ok(md.includes('2026-12-04') && md.includes('construction_year') && md.includes('majordhome_vide') && md.includes('active'));
});

test('ecartsDeCarte : vues et colonnes apparues ou disparues depuis la carte commitée', () => {
  const ancienne = construireCarte(JEU);
  const jeu = structuredClone(JEU);
  jeu.vues.push({ nom: 'majordhome_nouvelle', description: '', portee: 'entreprise', org: 'core', lignes: 1 });
  jeu.colonnes.push({ vue: 'majordhome_nouvelle', nom: 'id', type: 'uuid', description: '' });
  jeu.colonnes = jeu.colonnes.filter((c) => !(c.vue === 'majordhome_clients' && c.nom === 'city'));
  jeu.colonnes.push({ vue: 'majordhome_clients', nom: 'commune', type: 'text', description: '' });
  const e = ecartsDeCarte(ancienne, construireCarte(jeu));
  assert.deepEqual(e.vuesApparues, ['majordhome_nouvelle']);
  assert.deepEqual(e.vuesDisparues, []);
  assert.deepEqual(e.colonnesApparues, ['majordhome_clients.commune']);
  assert.deepEqual(e.colonnesDisparues, ['majordhome_clients.city']);
  assert.deepEqual(ecartsDeCarte(ancienne, ancienne), { vuesApparues: [], vuesDisparues: [], colonnesApparues: [], colonnesDisparues: [] });
  assert.deepEqual(ecartsDeCarte(null, ancienne).vuesApparues.length, 3);
});
