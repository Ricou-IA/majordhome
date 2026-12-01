// scripts/documents/classement-etape.test.mjs — étape de classement de l'edge documents-ingestion, dépendances factices
import test from 'node:test';
import assert from 'node:assert/strict';
import { classerDocuments } from '../../supabase/functions/documents-ingestion/classement.js';

const DOC = { id: 'd1', org_id: 'o1', storage_path: 'o1/equipment-models/manuel/a.pdf', essais: 0 };
const DOC2 = { id: 'd2', org_id: 'o2', storage_path: 'o2/equipments/e/b.pdf', essais: 1 };

/** Dépendances factices : chaque appel est enregistré dans `appels`, chaque fonction se surcharge. */
function deps({ docs = [DOC], reponse = { type: 'notice', donnees_client: false, raison: 'Notice.' }, pages = ['Notice du poêle'], ...surcharges } = {}) {
  const appels = { lister: [], telecharger: [], lireTexte: [], appeler: [], classer: [], rater: [], journaliser: [] };
  const file = [...docs]; // la base ne rend pas deux fois un document pris
  const base = {
    lister: async (limite) => file.splice(0, limite),
    telecharger: async () => new Uint8Array([37, 80, 68, 70]),
    lireTexte: async () => pages,
    choisir: (p) => ({ pages: p, pagesALire: [] }),
    appeler: async () => ({ ok: true, entree: reponse, usage: { input_tokens: 900, output_tokens: 40 }, dureeMs: 800 }),
    classer: async () => true,
    rater: async () => 'a_classer',
    journaliser: async () => {},
    tempsRestant: () => 10_000,
  };
  const d = { appels };
  for (const nom of Object.keys(base)) {
    const f = surcharges[nom] ?? base[nom];
    d[nom] = nom === 'tempsRestant' || nom === 'choisir'
      ? f
      : async (...args) => { appels[nom].push(args.length === 1 ? args[0] : args); return f(...args); };
  }
  return d;
}

test('document de produit : classé au type lu, un appel, un journal', async () => {
  const d = deps({ docs: [DOC], reponse: { type: 'notice', donnees_client: false, raison: 'Notice.' } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 1, echecs: 0 });
  assert.deepEqual(d.appels.classer[0].slice(0, 2), [DOC.id, 'notice']);
  assert.deepEqual(d.appels.classer[0][2], { type_lu: 'notice', donnees_client: false, raison: 'Notice.', modele: 'claude-haiku-5-5' });
  assert.equal(d.appels.appeler.length, 1);
  assert.equal(d.appels.journaliser.length, 1);
  assert.equal(d.appels.journaliser[0][0], DOC.org_id);
  assert.equal(d.appels.telecharger[0], DOC.storage_path);
});

test('le modèle ne reçoit que le début du texte', async () => {
  const d = deps({ pages: ['', 'A'.repeat(7000), 'B'], choisir: (p) => ({ pages: p, pagesALire: [] }) });
  await classerDocuments(d);
  assert.equal(d.appels.appeler[0].length, 6000);
  assert.ok(!d.appels.appeler[0].includes(DOC.storage_path) && !d.appels.appeler[0].includes('a.pdf'));
});

test('illisible : « autre » sans appel au modèle', async () => {
  const d = deps({ docs: [DOC], lireTexte: async () => { throw new Error('pdf'); } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 1, echecs: 0 });
  assert.equal(d.appels.appeler.length, 0);
  assert.equal(d.appels.journaliser.length, 0);
  assert.deepEqual(d.appels.classer[0], [DOC.id, 'autre', { raison_code: 'illisible' }]);
});

test('aucune page lisible : « autre », raison illisible, sans appel', async () => {
  const d = deps({ pages: ['', ''] });
  await classerDocuments(d);
  assert.equal(d.appels.appeler.length, 0);
  assert.deepEqual(d.appels.classer[0], [DOC.id, 'autre', { raison_code: 'illisible' }]);
  // pages à lire par l'image seulement (document scanné) : même issue
  const scan = deps({ pages: ['x y z', 'k'], choisir: (p) => ({ pages: p.map(() => ''), pagesALire: [1, 2] }) });
  await classerDocuments(scan);
  assert.equal(scan.appels.appeler.length, 0);
  assert.deepEqual(scan.appels.classer[0], [DOC.id, 'autre', { raison_code: 'illisible' }]);
});

test('fichier introuvable et trop lourd : « autre » avec leur raison', async () => {
  const absent = deps({ telecharger: async () => { throw Object.assign(new Error('absent'), { introuvable: true }); } });
  await classerDocuments(absent);
  assert.deepEqual(absent.appels.classer[0], [DOC.id, 'autre', { raison_code: 'fichier_introuvable' }]);
  assert.equal(absent.appels.rater.length, 0);
  const lourd = deps({ telecharger: async () => { throw Object.assign(new Error('lourd'), { tropLourd: true }); } });
  await classerDocuments(lourd);
  assert.deepEqual(lourd.appels.classer[0], [DOC.id, 'autre', { raison_code: 'trop_lourd' }]);
});

test('donnée de client : « autre » et partage bloqué', async () => {
  const d = deps({ reponse: { type: 'notice', donnees_client: true, raison: 'Courrier nominatif.' } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 1, echecs: 0 });
  assert.equal(d.appels.classer[0][1], 'autre');
  assert.equal(d.appels.classer[0][2].partage_bloque, true);
  assert.equal(d.appels.classer[0][2].raison_code, 'donnees_client');
});

test('réponse hors format : compté comme un essai raté', async () => {
  const d = deps({ docs: [DOC], reponse: { type: 'devis' } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 0, echecs: 1 });
  assert.deepEqual(d.appels.rater[0], [DOC.id, 'reponse_invalide']);
  assert.equal(d.appels.classer.length, 0);
  assert.equal(d.appels.journaliser.length, 1);
});

test('modèle indisponible : essai raté, journalisé quand même', async () => {
  const d = deps({ appeler: async () => ({ ok: false, usage: null, dureeMs: 120000 }) });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 0, echecs: 1 });
  assert.deepEqual(d.appels.rater[0], [DOC.id, 'ia_indisponible']);
  assert.equal(d.appels.journaliser.length, 1);
  assert.equal(d.appels.classer.length, 0);
});

test('stockage en panne : essai raté, pas de classement', async () => {
  const d = deps({ telecharger: async () => { throw new Error('503'); } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 0, echecs: 1 });
  assert.deepEqual(d.appels.rater[0], [DOC.id, 'stockage_indisponible']);
  assert.equal(d.appels.classer.length, 0);
});

test('type corrigé à la main entre-temps : rien n’est compté classé', async () => {
  const d = deps({ classer: async () => false });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 0, echecs: 0 });
  assert.equal(d.appels.rater.length, 0);
});

test('une erreur sur un document ne bloque pas le suivant', async () => {
  let n = 0;
  const d = deps({ docs: [DOC, DOC2], classer: async () => { n += 1; if (n === 1) throw new Error('base'); return true; } });
  assert.deepEqual(await classerDocuments(d), { vus: 2, classes: 1, echecs: 1 });
  assert.deepEqual(d.appels.rater[0], [DOC.id, 'erreur']);
  assert.equal(d.appels.classer[1][0], DOC2.id);
});

test('le journal en panne n’échoue pas le classement', async () => {
  const d = deps({ journaliser: async () => { throw new Error('journal'); } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 1, echecs: 0 });
});

test('même le compte de l’essai raté en panne ne bloque pas le suivant', async () => {
  const d = deps({ docs: [DOC, DOC2], telecharger: async (chemin) => { if (chemin === DOC.storage_path) throw new Error('503'); return new Uint8Array([1]); },
    rater: async () => { throw new Error('base'); } });
  const r = await classerDocuments(d);
  assert.deepEqual(r, { vus: 2, classes: 1, echecs: 1 }); // l'essai raté n'est compté qu'une fois
  assert.equal(d.appels.rater.length, 1);
});

test('plus de temps : rien n’est commencé', async () => {
  const d = deps({ docs: [DOC, DOC2], tempsRestant: () => 0 });
  assert.deepEqual(await classerDocuments(d), { vus: 0, classes: 0, echecs: 0 });
  assert.equal(d.appels.telecharger.length, 0);
  assert.equal(d.appels.lister.length, 0); // lister marquerait les documents « pris » pour rien
});

test('le temps s’épuise en cours de passage : les suivants attendent', async () => {
  let restant = 1;
  const d = deps({ docs: [DOC, DOC2], tempsRestant: () => restant, classer: async () => { restant = 0; return true; } });
  assert.deepEqual(await classerDocuments(d), { vus: 1, classes: 1, echecs: 0 });
});

test('un document à la fois : une edge coupée en plein traitement n’en retient qu’un', async () => {
  const d = deps({ docs: [DOC, DOC2] });
  assert.deepEqual(await classerDocuments(d), { vus: 2, classes: 2, echecs: 0 });
  assert.deepEqual(d.appels.lister, [1, 1, 1]); // le troisième appel ne rend rien : fin du passage
  // le second document n'est pris qu'après le traitement du premier
  const d2 = deps({ docs: [DOC, DOC2], telecharger: async () => { throw new Error('edge coupée'); }, rater: async () => { throw new Error('edge coupée'); } });
  await classerDocuments(d2);
  assert.ok(d2.appels.lister.every((n) => n === 1));
});

test('dix documents au plus par passage', async () => {
  const douze = Array.from({ length: 12 }, (_, i) => ({ ...DOC, id: `d${i}` }));
  const d = deps({ docs: douze });
  assert.deepEqual(await classerDocuments(d), { vus: 10, classes: 10, echecs: 0 });
  assert.equal(d.appels.lister.length, 10);
});

test('aucun document à classer : un seul appel, rien de fait', async () => {
  const d = deps({ docs: [] });
  assert.deepEqual(await classerDocuments(d), { vus: 0, classes: 0, echecs: 0 });
  assert.deepEqual(d.appels.lister, [1]);
});
