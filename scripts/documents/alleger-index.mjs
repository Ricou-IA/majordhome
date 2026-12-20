#!/usr/bin/env node
// Alléger l'index du RAG : retirer les documents communs d'une marque (passages, vecteurs, questions types), puis rendre
// la place et refaire les index de vecteurs. Plan et déroulé : docs/superpowers/plans/2026-12-20-alleger-index-rag.md.
// Cause (2026-12-20, alerte Supabase « Disk IO Budget ») : les index HNSW (1,2 Go) ne tiennent plus en mémoire.
//
// Une étape par appel, dans cet ordre ; chacune vérifie ce dont elle dépend et s'arrête au premier écart :
//   node scripts/documents/alleger-index.mjs --etape bilan          --marque PALAZZETTI   (lecture seule, par défaut)
//   node scripts/documents/alleger-index.mjs --etape essai-tache                           (tâche pg_cron unique à blanc)
//   node scripts/documents/alleger-index.mjs --etape index-retirer                         (DROP des deux index HNSW)
//   node scripts/documents/alleger-index.mjs --etape retirer        --marque PALAZZETTI [--lot 10]
//   node scripts/documents/alleger-index.mjs --etape compacter                             (CLUSTER des tables de vecteurs)
//   node scripts/documents/alleger-index.mjs --etape index-refaire                         (CREATE des deux index HNSW)
// Toutes exigent le cron documents-ingestion en pause et aucun document au bail vivant. [--env .env.local]
// Requêtes par l'API de gestion de Supabase (SUPABASE_ACCESS_TOKEN), sous le rôle postgres. Cette API coupe une requête
// à 125 s (HTTP 524, mesuré le 2026-12-20) : « compacter » et « index-refaire » passent par une tâche pg_cron programmée
// pour UNE exécution (à une minute précise), suivie dans cron.job_run_details puis retirée.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROJET = 'ejqqqwudmizqisdkxohw';
const arg = (nom) => { const i = process.argv.indexOf(nom); return i > 0 ? process.argv[i + 1] : undefined; };
const etape = arg('--etape') ?? 'bilan';
const marque = arg('--marque');
const lot = Number(arg('--lot') ?? 10);
const fichierEnv = arg('--env') ?? '.env.local';

const ETAPES = ['bilan', 'essai-tache', 'index-retirer', 'retirer', 'compacter', 'index-refaire'];
if (!ETAPES.includes(etape)) { console.error(`--etape : ${ETAPES.join(' | ')}`); process.exit(2); }
if (['bilan', 'retirer'].includes(etape) && !/^[A-Za-z0-9 _-]{2,40}$/.test(marque ?? '')) {
  console.error('--marque : nom de marque (lettres, chiffres, espace, tiret)'); process.exit(2);
}
if (!(Number.isInteger(lot) && lot >= 1 && lot <= 50)) { console.error('--lot : entier de 1 à 50'); process.exit(2); }

// Définitions relevées en production le 2026-12-20 (pg_get_indexdef) : recréées à l'identique.
const INDEX_HNSW = [
  { nom: 'rag_vecteurs_openai_3_small_idx', table: 'rag_vecteurs' },
  { nom: 'rag_question_vecteurs_openai_3_small_idx', table: 'rag_question_vecteurs' },
].map((i) => ({
  ...i,
  creer: `CREATE INDEX IF NOT EXISTS ${i.nom} ON majordhome.${i.table} USING hnsw (((embedding)::vector(1536)) vector_cosine_ops) `
    + `WITH (m='16', ef_construction='64') WHERE (modele = 'openai/text-embedding-3-small'::text)`,
}));
// Tables réécrites par « compacter », avec l'index btree qui fixe l'ordre de réécriture.
const A_COMPACTER = [
  { table: 'rag_question_vecteurs', index: 'rag_question_vecteurs_pkey' },
  { table: 'rag_vecteurs', index: 'rag_vecteurs_pkey' },
];

const env = Object.fromEntries(fs.readFileSync(path.resolve(RACINE, fichierEnv), 'utf8').split(/\r?\n/)
  .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
if (!env.SUPABASE_ACCESS_TOKEN) { console.error('SUPABASE_ACCESS_TOKEN absent du fichier d\'environnement'); process.exit(2); }

function arreter(raison) { console.error(`ARRÊT : ${raison}`); process.exit(1); }
const secondes = (debut) => Math.round((Date.now() - debut) / 100) / 10;

/** Une requête, une session : `set statement_timeout` en tête vaut pour la suite de la même requête. Pas de reprise
 *  automatique : une écriture coupée se vérifie à la main avant de relancer (les étapes sont rejouables). */
async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${PROJET}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const corps = await r.json().catch(() => null);
  if (!r.ok) throw new Error(corps?.message ?? `HTTP ${r.status}`);
  return corps;
}
const litteral = (s) => `'${String(s).replace(/'/g, "''")}'`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Opération longue dans la base, hors de l'API : tâche pg_cron programmée à la minute qui suit la prochaine (horloge
 *  de pg_cron en GMT), donc une seule exécution ; suivie jusqu'à sa fin, puis retirée. Une tâche qui dépasse le délai
 *  n'est PAS retirée (elle tourne encore) : le message dit quoi vérifier. */
async function tacheUnique(nom, commande, maxMinutes = 60) {
  const [p] = await sql(`SELECT cron.schedule(${litteral(nom)},
      to_char(now() AT TIME ZONE 'UTC' + interval '2 minutes', 'FMMI FMHH24 FMDD FMMM') || ' *', ${litteral(commande)}) AS jobid`);
  console.log(`${nom} : tâche pg_cron ${p.jobid} programmée, départ dans moins de 2 min`);
  const debut = Date.now();
  for (;;) {
    await pause(15_000);
    const [r] = await sql(`SELECT status, return_message, start_time, end_time, round(extract(epoch FROM end_time - start_time))::int AS duree
      FROM cron.job_run_details WHERE jobid = ${p.jobid} ORDER BY runid DESC LIMIT 1`);
    if (r && (r.status === 'succeeded' || r.status === 'failed')) {
      await sql(`SELECT cron.unschedule(jobid) FROM cron.job WHERE jobid = ${p.jobid}`);
      if (r.status === 'failed') arreter(`${nom} : ${r.return_message}`);
      console.log(`${nom} : fini en ${r.duree} s`);
      return;
    }
    if (Date.now() - debut > maxMinutes * 60_000) {
      arreter(`${nom} : pas fini après ${maxMinutes} min (état ${r?.status ?? 'pas encore parti'}). Tâche ${p.jobid} laissée en place : `
        + `suivre cron.job_run_details, puis select cron.unschedule(${p.jobid}) une fois finie`);
    }
  }
}
const filtreMarque = () => `d.couche = 'commune' AND d.statut <> 'doublon' AND upper(btrim(d.marque)) = upper(${litteral(marque)})`;

/** Préalables communs : cron en pause, aucun document au bail vivant (l'ingestion écrirait pendant l'opération). */
async function verifierCalme() {
  const [etat] = await sql(`SELECT
      (SELECT bool_or(j.active) FROM cron.job j WHERE j.jobname = 'documents-ingestion') AS cron_actif,
      (SELECT count(*) FROM majordhome.rag_documents d WHERE d.statut = 'en_cours' AND d.bail_jusqu_a > now())::int AS baux,
      (SELECT count(*) FROM majordhome.rag_documents d WHERE d.enrichissement = 'en_cours' AND d.enrichissement_bail_jusqua > now())::int AS baux_enrichissement`);
  if (etat.cron_actif !== false) arreter('le cron documents-ingestion doit être en pause : select cron.alter_job(34, active := false)');
  if (etat.baux > 0 || etat.baux_enrichissement > 0) {
    arreter(`${etat.baux} document(s) et ${etat.baux_enrichissement} enrichissement(s) au bail vivant : attendre leur fin`);
  }
}

async function tailles() {
  return sql(`SELECT c.relname AS objet, pg_size_pretty(pg_total_relation_size(c.oid)) AS taille
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'majordhome' AND c.relname IN ('rag_question_vecteurs', 'rag_vecteurs', 'rag_passages',
      'rag_passage_questions', ${INDEX_HNSW.map((i) => litteral(i.nom)).join(', ')})
    ORDER BY pg_total_relation_size(c.oid) DESC`);
}

async function indexPresents() {
  const lignes = await sql(`SELECT c.relname AS nom FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'majordhome' AND c.relname IN (${INDEX_HNSW.map((i) => litteral(i.nom)).join(', ')})`);
  return new Set(lignes.map((l) => l.nom));
}

// ── bilan : lecture seule ───────────────────────────────────────────────────────────────────────────────────────
async function bilan() {
  const parStatut = await sql(`SELECT d.statut, d.priorite, count(*)::int AS documents, COALESCE(sum(d.nb_passages), 0)::int AS passages_annonces
    FROM majordhome.rag_documents d WHERE ${filtreMarque()} GROUP BY 1, 2 ORDER BY 1, 2`);
  const [reste] = await sql(`SELECT count(*)::int AS passages FROM majordhome.rag_passages p
    WHERE p.document_id IN (SELECT d.id FROM majordhome.rag_documents d WHERE ${filtreMarque()})`);
  const [cron] = await sql(`SELECT j.active FROM cron.job j WHERE j.jobname = 'documents-ingestion'`);
  console.log(`Marque ${marque} — documents communs par statut et priorité :`);
  console.table(parStatut);
  console.log(`Passages encore en base pour cette marque : ${reste.passages}`);
  console.log(`Cron documents-ingestion actif : ${cron?.active}`);
  console.log(`Index HNSW présents : ${[...(await indexPresents())].join(', ') || 'aucun'}`);
  console.table(await tailles());
}

// ── essai-tache : la tâche pg_cron unique sur « SELECT 1 », avant de lui confier les étapes longues ──────────────
async function essaiTache() {
  await tacheUnique('rag-alleger-essai', 'SELECT 1', 5);
  const [reste] = await sql(`SELECT count(*)::int AS n FROM cron.job WHERE jobname LIKE 'rag-alleger-%'`);
  if (reste.n) arreter(`${reste.n} tâche(s) rag-alleger-* encore programmée(s)`);
  console.log('Tâche unique : programmée, exécutée une fois, retirée.');
}

// ── index-retirer : DROP des deux index HNSW (les définitions sont dans ce script) ───────────────────────────────
async function indexRetirer() {
  await verifierCalme();
  for (const i of INDEX_HNSW) {
    const debut = Date.now();
    await sql(`SET lock_timeout = '10s'; DROP INDEX IF EXISTS majordhome.${i.nom}`);
    console.log(`${i.nom} supprimé (${secondes(debut)} s)`);
  }
  if ((await indexPresents()).size) arreter('un index HNSW est encore présent');
  console.log('Les deux index HNSW sont retirés. La recherche reste possible (lecture complète, lente) jusqu\'à « index-refaire ».');
}

// ── retirer : par lots, rag_documents_retirer_index ──────────────────────────────────────────────────────────────
async function retirer() {
  await verifierCalme();
  const presents = await indexPresents();
  if (presents.size) arreter(`index HNSW encore présents (${[...presents].join(', ')}) : lancer d'abord « index-retirer »`);
  // À faire : tout document de la marque qui n'est pas déjà en stock sans passage (rejouable après un arrêt).
  const aFaire = await sql(`SELECT d.id FROM majordhome.rag_documents d WHERE ${filtreMarque()}
      AND (d.statut <> 'en_attente' OR d.priorite > 0 OR EXISTS (SELECT 1 FROM majordhome.rag_passages p WHERE p.document_id = d.id))
    ORDER BY d.created_at, d.id`);
  console.log(`${aFaire.length} document(s) ${marque} à retirer, par lots de ${lot}.`);
  let documents = 0; let passages = 0; let lents = 0;
  for (let k = 0; k < aFaire.length; k += lot) {
    const ids = aFaire.slice(k, k + lot).map((l) => l.id);
    const debut = Date.now();
    let r;
    try {
      [r] = await sql(`SET statement_timeout = '110s'; SELECT public.rag_documents_retirer_index(ARRAY[${ids.map(litteral).join(', ')}]::uuid[]) AS r`);
    } catch (e) {
      arreter(`lot ${k / lot + 1} : ${e.message} (rien n'est perdu : relancer l'étape reprend où elle en est)`);
    }
    const duree = secondes(debut);
    documents += r.r.documents; passages += r.r.passages;
    console.log(`lot ${k / lot + 1} : ${r.r.documents} document(s), ${r.r.passages} passage(s), ${duree} s — total ${documents} / ${passages}`);
    lents = duree > 60 ? lents + 1 : 0;
    if (lents >= 2) arreter('deux lots de plus de 60 s de suite : base trop chargée, reprendre plus tard ou avec --lot plus petit');
    await pause(1500);
  }
  const [reste] = await sql(`SELECT count(*)::int AS n FROM majordhome.rag_passages p
    WHERE p.document_id IN (SELECT d.id FROM majordhome.rag_documents d WHERE ${filtreMarque()})`);
  if (reste.n) arreter(`${reste.n} passage(s) ${marque} encore en base`);
  console.log(`Fini : ${documents} document(s) remis en stock, ${passages} passage(s) retirés. Suite : « compacter ».`);
}

// ── compacter : réécrit les tables de vecteurs (place rendue au disque), sans index HNSW à reconstruire ─────────────
async function compacter() {
  await verifierCalme();
  const presents = await indexPresents();
  if (presents.size) arreter(`index HNSW présents (${[...presents].join(', ')}) : CLUSTER les reconstruirait ; « index-retirer » d'abord`);
  for (const { table, index } of A_COMPACTER) {
    await tacheUnique(`rag-alleger-compacter-${table}`, `SET statement_timeout = 0; SET lock_timeout = '30s'; `
      + `SET maintenance_work_mem = '256MB'; CLUSTER majordhome.${table} USING ${index}; ANALYZE majordhome.${table}`);
  }
  console.table(await tailles());
  console.log('Suite : « index-refaire ».');
}

// ── index-refaire : CREATE des deux index HNSW, définitions identiques à la production ───────────────────────────
async function indexRefaire() {
  await verifierCalme();
  for (const i of INDEX_HNSW) {
    await tacheUnique(`rag-alleger-index-${i.table}`,
      `SET statement_timeout = 0; SET lock_timeout = '30s'; SET maintenance_work_mem = '256MB'; ${i.creer}`);
  }
  const presents = await indexPresents();
  if (presents.size !== INDEX_HNSW.length) arreter('un index HNSW manque après reconstruction');
  const invalides = await sql(`SELECT c.relname FROM pg_index x JOIN pg_class c ON c.oid = x.indexrelid
    WHERE c.relname IN (${INDEX_HNSW.map((i) => litteral(i.nom)).join(', ')}) AND NOT (x.indisvalid AND x.indisready)`);
  if (invalides.length) arreter(`index invalide : ${invalides.map((l) => l.relname).join(', ')}`);
  console.table(await tailles());
  console.log('Index refaits. Reprise de l\'ingestion : select cron.alter_job(34, active := true) — décision d\'Eric.');
}

const debut = Date.now();
await ({ bilan, 'essai-tache': essaiTache, 'index-retirer': indexRetirer, retirer, compacter, 'index-refaire': indexRefaire })[etape]();
console.log(`(${etape} : ${secondes(debut)} s)`);
