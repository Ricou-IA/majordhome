// Tests des règles du banc de l'assistant (scripts/assistant/banc-regles.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { jugerReponse, lireErreurApi, refuseLeChoixForce, refuseeParLeFiltre, resumer } from './banc-regles.mjs';

const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const lignes = (n, extra = []) => [...extra, ...Array.from({ length: n - extra.length }, (_, i) => ({ lead_id: `x${i}`, nom: `L${i}` }))];
const ATTENDU = { impossible: false, nombre: 38, tolerance: 3, temoins: [T1, T2], colonne_temoin: 'lead_id' };

test('juste : nombre dans la tolérance et tous les témoins présents', () => {
  const obtenu = { impossible: false, erreur: null, nombre: 40, lignes: lignes(40, [{ lead_id: T1 }, { lead_id: T2 }]) };
  assert.deepEqual(jugerReponse(ATTENDU, obtenu), { juste: true, raison: 'nombre et témoins concordent' });
});

test('faux par le nombre', () => {
  const obtenu = { impossible: false, erreur: null, nombre: 52, lignes: lignes(52, [{ lead_id: T1 }, { lead_id: T2 }]) };
  const j = jugerReponse(ATTENDU, obtenu);
  assert.equal(j.juste, false);
  assert.match(j.raison, /52.*38/);
});

test('faux par un témoin absent', () => {
  const obtenu = { impossible: false, erreur: null, nombre: 38, lignes: lignes(38, [{ lead_id: T1 }]) };
  const j = jugerReponse(ATTENDU, obtenu);
  assert.equal(j.juste, false);
  assert.match(j.raison, /témoin/);
});

test('témoins : la colonne témoin absente du résultat rend la réponse fausse', () => {
  const obtenu = { impossible: false, erreur: null, nombre: 38, lignes: Array.from({ length: 38 }, () => ({ nom: 'x' })) };
  assert.equal(jugerReponse(ATTENDU, obtenu).juste, false);
});

test('impossible attendu et obtenu : juste ; l’un sans l’autre : faux', () => {
  const impossible = { impossible: true };
  assert.equal(jugerReponse(impossible, { impossible: true, erreur: null, nombre: 0, lignes: [] }).juste, true);
  assert.equal(jugerReponse(impossible, { impossible: false, erreur: null, nombre: 3, lignes: lignes(3) }).juste, false);
  assert.equal(jugerReponse(ATTENDU, { impossible: true, erreur: null, nombre: 0, lignes: [] }).juste, false);
});

test('erreur SQL : faux, quelle que soit l’attente', () => {
  const obtenu = { impossible: false, erreur: '42703 : column x does not exist', nombre: 0, lignes: [] };
  assert.deepEqual(jugerReponse(ATTENDU, obtenu), { juste: false, raison: 'la requête a échoué' });
});

test('valeur attendue (question « combien ») : un nombre de la première ligne, dans la tolérance', () => {
  const attendu = { impossible: false, valeur: 876, tolerance: 5 };
  assert.equal(jugerReponse(attendu, { impossible: false, erreur: null, nombre: 1, lignes: [{ total: 878 }] }).juste, true);
  assert.equal(jugerReponse(attendu, { impossible: false, erreur: null, nombre: 1, lignes: [{ total: '874' }] }).juste, true, 'un bigint arrive en texte');
  assert.equal(jugerReponse(attendu, { impossible: false, erreur: null, nombre: 1, lignes: [{ total: 700 }] }).juste, false);
  assert.equal(jugerReponse(attendu, { impossible: false, erreur: null, nombre: 0, lignes: [] }).juste, false);
});

test('nombre attendu absent : seuls les témoins comptent ; sans témoins : seul le nombre', () => {
  const sansNombre = { impossible: false, temoins: [T1], colonne_temoin: 'client_id' };
  assert.equal(jugerReponse(sansNombre, { impossible: false, erreur: null, nombre: 900, lignes: [{ client_id: T1 }] }).juste, true);
  const sansTemoin = { impossible: false, nombre: 10, tolerance: 0 };
  assert.equal(jugerReponse(sansTemoin, { impossible: false, erreur: null, nombre: 10, lignes: lignes(10) }).juste, true);
  assert.equal(jugerReponse(sansTemoin, { impossible: false, erreur: null, nombre: 11, lignes: lignes(11) }).juste, false);
});

test('attendu non établi : jamais « juste »', () => {
  assert.deepEqual(jugerReponse({ impossible: false }, { impossible: false, erreur: null, nombre: 3, lignes: lignes(3) }),
    { juste: false, raison: 'attendu non établi' });
  assert.equal(jugerReponse(null, { impossible: false, erreur: null, nombre: 3, lignes: lignes(3) }).juste, false);
});

test('resumer : justes, exécutables, impossibles justes, durées, coût moyen', () => {
  const resultats = [
    { juste: true, attendu_impossible: false, obtenu: { impossible: false, erreur: null }, duree_ms: 1000, cout_usd: 0.04 },
    { juste: false, attendu_impossible: false, obtenu: { impossible: false, erreur: '42703' }, duree_ms: 3000, cout_usd: 0.08 },
    { juste: true, attendu_impossible: true, obtenu: { impossible: true, erreur: null }, duree_ms: 2000, cout_usd: 0.03 },
    { juste: false, attendu_impossible: true, obtenu: { impossible: false, erreur: null }, duree_ms: 9000, cout_usd: null },
  ];
  assert.deepEqual(resumer(resultats), {
    questions: 4, justes: 2, executables: 2, impossibles_justes: 1, duree_p50: 2000, duree_p95: 9000, cout_moyen_usd: 0.05, cout_froid_usd: 0.04,
  });
  assert.deepEqual(resumer([]), { questions: 0, justes: 0, executables: 0, impossibles_justes: 0, duree_p50: null, duree_p95: null, cout_moyen_usd: null, cout_froid_usd: null });
});

test('refuseeParLeFiltre : le banc n’envoie à la base que ce que la lecture de production accepterait', () => {
  for (const sql of [
    'select 1; delete from public.majordhome_clients', 'select 1) x; commit; select * from (select 1', 'update public.x set a = 1',
    'select 1 -- note', 'select 1 /* note */', 'select set_config(\'role\', \'service_role\', true)', 'select pg_sleep(7)',
    'select * from majordhome.clients', 'select * from core . organizations', 'select * from "auth".users', 'select public.x()::regclass',
    'select current_setting(\'a\')', 'select obj_description(1)', 'explain select 1', '', 'select ' + 'a'.repeat(8001),
  ]) assert.equal(refuseeParLeFiltre(sql), true, sql.slice(0, 60));
  for (const sql of [
    'select sav_description from public.majordhome_entretien_sav', 'with a as (select 1 as n) select * from a',
    'SELECT c.id AS client_id FROM public.majordhome_clients c WHERE c.org_id = \'x\'', 'select short_description from public.majordhome_catalog_items',
  ]) assert.equal(refuseeParLeFiltre(sql), false, sql.slice(0, 60));
});

test('lireErreurApi : code et message d’une erreur de l’API de management', () => {
  assert.deepEqual(lireErreurApi('Failed to run sql query: ERROR:  42703: column "x" does not exist\nLINE 3: select x\n        ^\n'),
    { code: '42703', message: 'column "x" does not exist' });
  assert.deepEqual(lireErreurApi('Failed to run sql query: ERROR:  57014: canceling statement due to statement timeout\n'),
    { code: '57014', message: 'canceling statement due to statement timeout' });
  assert.deepEqual(lireErreurApi('502 Bad Gateway'), { code: '', message: '502 Bad Gateway' });
  assert.deepEqual(lireErreurApi(null), { code: '', message: '' });
});

test('refuseLeChoixForce : seul le 400 du choix d’outil forcé fait rejouer l’appel en choix libre, comme l’edge', () => {
  const refus = '{"type":"error","error":{"type":"invalid_request_error","message":"tool_choice: type \\"tool\\" and \\"any\\" are not supported for this model."}}';
  assert.equal(refuseLeChoixForce(400, refus), true);
  assert.equal(refuseLeChoixForce(400, '{"error":{"message":"max_tokens: too large"}}'), false);
  assert.equal(refuseLeChoixForce(429, refus), false);
  assert.equal(refuseLeChoixForce(400, null), false);
});
