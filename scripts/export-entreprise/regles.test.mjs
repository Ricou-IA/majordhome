import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOSSIERS, EXCLUES, MOTIFS, TABLES } from './classement.mjs';
import {
  celluleExcel, cheminFichier, controlerClassement, estSecret, imageEmbarquee, lisezMoi, pageSql, porteeSql, sansSecrets,
} from './regles.mjs';

const ids = { core: '11111111-1111-4111-8111-111111111111', metier: '22222222-2222-4222-8222-222222222222' };
const col = (...noms) => noms.map((nom) => ({ nom, type: nom === 'id' || nom.endsWith('_id') ? 'uuid' : 'text' }));
const colonnes = {
  'core.organizations': col('id', 'settings'), 'core.projects': col('id', 'org_id'), 'majordhome.clients': col('id', 'org_id'),
  'majordhome.leads': col('id', 'org_id'), 'majordhome.interventions': col('id', 'project_id'), 'majordhome.sources': col('id', 'org_id'),
  'majordhome.organizations': col('id', 'core_org_id'), 'majordhome.statuses': col('id'), 'majordhome.rien': col('id'),
};
const DEUX = `('${ids.core}', '${ids.metier}')`;

test('classement : une table est exportée ou exclue, jamais les deux ; noms de fichiers uniques', () => {
  assert.deepEqual(Object.keys(TABLES).filter((t) => EXCLUES[t]), []);
  assert.ok(Object.values(EXCLUES).every((motif) => MOTIFS[motif]));
  assert.ok(Object.values(TABLES).every((d) => DOSSIERS[d.dossier] && /^[a-z0-9-]{1,31}$/.test(d.fichier) && d.contenu));
  const noms = Object.values(TABLES).map((d) => d.fichier);
  assert.equal(new Set(noms).size, noms.length);
  for (const d of Object.values(TABLES)) for (const [, parent] of d.par ?? []) assert.ok(TABLES[parent], parent);
});

test('contrôle : une table nouvelle ou disparue est signalée', () => {
  const base = [...Object.keys(TABLES), ...Object.keys(EXCLUES)];
  assert.deepEqual(controlerClassement(base), { oubliees: [], disparues: [] });
  assert.deepEqual(controlerClassement([...base.slice(1), 'majordhome.nouvelle']), { oubliees: ['majordhome.nouvelle'], disparues: [base[0]] });
});

test('portée : toujours filtrée sur l’entreprise', () => {
  assert.equal(porteeSql('core.organizations', colonnes, ids), `id = '${ids.core}'`);
  assert.equal(porteeSql('majordhome.clients', colonnes, ids), `org_id IN ${DEUX}`);
  assert.equal(porteeSql('majordhome.organizations', colonnes, ids), `core_org_id IN ${DEUX}`);
  assert.equal(porteeSql('majordhome.sources', colonnes, ids), `(org_id IN ${DEUX} OR org_id IS NULL)`);
  assert.equal(porteeSql('majordhome.interventions', colonnes, ids), `("project_id" IN (SELECT id FROM core.projects WHERE org_id IN ${DEUX}))`);
  assert.match(porteeSql('majordhome.intervention_technicians', colonnes, ids), /interventions WHERE \("project_id" IN \(SELECT id FROM core\.projects WHERE org_id IN/);
  assert.match(porteeSql('majordhome.pellets_orders', colonnes, ids), /clients .* OR .*leads /);
  assert.equal(porteeSql('majordhome.clients', colonnes, { core: ids.core, metier: null }), `org_id IN ('${ids.core}')`);
});

test('portée : sans identifiant valide ou sans rattachement, refus', () => {
  assert.throws(() => porteeSql('majordhome.rien', colonnes, ids), /aucune portée/);
  for (const mauvais of [{ core: null, metier: ids.metier }, { core: "x' OR true --", metier: null }, { core: ids.core, metier: '%' }]) {
    assert.throws(() => porteeSql('majordhome.clients', colonnes, mauvais), /invalide/);
  }
  // Seules les listes de libellés sont lues en entier.
  assert.deepEqual(Object.keys(TABLES).filter((t) => TABLES[t].toutes), ['majordhome.statuses']);
  assert.deepEqual(Object.keys(TABLES).filter((t) => TABLES[t].communes), ['majordhome.sources']);
});

test('page : tout en texte, sans colonne secrète, à la suite de la dernière clé', () => {
  const c = [{ nom: 'id', type: 'bigint' }, { nom: 'prix', type: 'numeric(12,2)' }, { nom: 'pin_hash', type: 'text' }];
  const base = { table: 'majordhome.x', colonnes: c, cle: ['id'], portee: 'org_id = 1', taille: 500 };
  const q = pageSql(base);
  assert.equal(q, 'SELECT "id"::text AS "id", "prix"::text AS "prix", "id"::text AS "__cle0" FROM majordhome.x WHERE org_id = 1 ORDER BY majordhome.x."id" LIMIT 500');
  assert.match(pageSql({ ...base, apres: ["1'0"] }), /AND \("id"\) > \('1''0'::bigint\)/);
});

test('secrets : colonnes et réglages', () => {
  for (const n of ['token', 'from_token', 'pellets_total_token_used_at', 'pin_hash', 'gsc_refresh_token', 'webhook_secret_mode', 'api_key']) assert.ok(estSecret(n), n);
  for (const n of ['model_key', 'pdf_sha256', 'capital', 'code_ean', 'email']) assert.ok(!estSecret(n), n);
  assert.equal(sansSecrets('{"a":1,"gsc_refresh_token":"x","stripe":{"secret":"y","actif":true},"l":[{"token":1,"b":2}]}'), '{"a":1,"stripe":{"actif":true},"l":[{"b":2}]}');
  assert.equal(sansSecrets('Le client a perdu son token'), 'Le client a perdu son token');
  assert.equal(sansSecrets('https://x/sign/certificats/a.pdf?token=eyJ.a-b_c.d'), 'https://x/sign/certificats/a.pdf');
  assert.equal(sansSecrets(null), null);
});

test('signature : image sortie de la cellule', () => {
  const r = imageEmbarquee('data:image/png;base64,iVBORw0K');
  assert.equal(r.extension, 'png');
  assert.equal(r.contenu.toString('base64'), 'iVBORw0K');
  assert.equal(imageEmbarquee('data:image/jpeg;base64,AAAA').extension, 'jpg');
  for (const v of [null, '', 'https://x/y.png', 'data:text/html;base64,AAAA']) assert.equal(imageEmbarquee(v), null);
});

test('fichiers : jamais ceux d’une autre entreprise, nom valable sous Windows', () => {
  assert.equal(cheminFichier('quotes', `${ids.core}/a/devis.pdf`, ids), 'fichiers/quotes/a/devis.pdf');
  assert.equal(cheminFichier('contracts', `${ids.metier}/a:b?.pdf`, ids), 'fichiers/contracts/a_b_.pdf');
  assert.equal(cheminFichier('contracts', `${ids.core}/../x.pdf`, ids), 'fichiers/contracts/_/x.pdf');
  assert.throws(() => cheminFichier('quotes', '33333333-3333-4333-8333-333333333333/a.pdf', ids), /autre entreprise/);
  assert.throws(() => cheminFichier('quotes', `${ids.core}/`, ids), /illisible/);
});

test('cellule Excel : les nombres sont des nombres, un téléphone reste un texte', () => {
  assert.equal(celluleExcel('12.50', 'numeric(12,2)'), 12.5);
  assert.equal(celluleExcel('0612345678', 'text'), '0612345678');
  assert.equal(celluleExcel('12345678901234567', 'bigint'), '12345678901234567');
  assert.equal(celluleExcel(null, 'integer'), null);
  assert.ok(celluleExcel('x'.repeat(40_000), 'text').length < 32_767);
});

test('LISEZ-MOI : dit quand les fichiers manquent', () => {
  const base = { entreprise: 'Essai', date: '23 décembre 2026', tables: 3, lignes: 12, fichiers: 4 };
  assert.match(lisezMoi({ ...base, sansFichiers: true }), /non compris dans cette copie/);
  assert.match(lisezMoi({ ...base, sansFichiers: false }), /4 photos et documents/);
});
