#!/usr/bin/env node
// Réindexation d'une liste de documents COMMUNS, UN À LA FOIS (incident du 2026-12-07 : une réindexation de masse a
// saturé la base). Pour chaque document : reprise par reprendre-document-commun.mjs (texte gardé ; --relire-pages si
// la liste donne des pages à relire par l'image), puis attente que le document soit prêt, découpé à la version
// courante, sur une nouvelle génération ET enrichi, avant de passer au suivant.
//
// S'arrête au premier incident : reprise refusée, préparation, ingestion ou enrichissement en échec, document qui ne
// finit pas dans le délai, passage du cron de plus de 140 s, lecture de la base anormalement lente.
// Chaque document fini est noté dans le journal (une ligne JSON) ; relancer la commande reprend après le dernier fini.
//
// node scripts/documents/reindexer-un-par-un.mjs --liste <json> --journal <jsonl> [--max-minutes 60] [--env .env.local]
//   --plafond-usd 30 : arrêt avant le document qui pourrait faire dépasser ce montant (dépense de CE passage).
//   liste : [{ "id": "<uuid>", "titre": "…", "pages": [12, 59] }] dans l'ordre voulu ("pages" facultatif).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DECOUPAGE } from '../../src/lib/documents/reglages.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (nom) => { const i = process.argv.indexOf(nom); return i > 0 ? process.argv[i + 1] : undefined; };
const fichierListe = arg('--liste');
const fichierJournal = arg('--journal');
const maxMinutes = Number(arg('--max-minutes') ?? 60);
const fichierEnv = arg('--env') ?? '.env.local';
// Plafond de dépense du passage : un document n'est pas commencé si, au pire (COUT_PAGE_DENSE_USD la page relue), il
// le ferait dépasser. Mesuré le 2026-12-14 sur AFMA-1 : 0,075 $ la page d'abaques, 0,094 $ l'appel coupé.
const plafondUsd = arg('--plafond-usd') === undefined ? null : Number(arg('--plafond-usd'));
const COUT_PAGE_DENSE_USD = 0.09;
if (plafondUsd !== null && !(plafondUsd > 0)) { console.error('--plafond-usd : montant positif'); process.exit(2); }
let depenseUsd = 0;
if (!fichierListe || !fichierJournal || !(maxMinutes > 0)) {
  console.error('Usage : --liste <json> --journal <jsonl> [--max-minutes 60] [--env .env.local]'); process.exit(2);
}
const liste = JSON.parse(fs.readFileSync(fichierListe, 'utf8'));
if (!Array.isArray(liste) || liste.some((d) => !/^[0-9a-f-]{36}$/i.test(d?.id ?? '')
  || (d.pages !== undefined && (!Array.isArray(d.pages) || d.pages.some((n) => !Number.isInteger(n) || n < 1))))) {
  console.error('liste invalide : [{ id, titre, pages? }]'); process.exit(2);
}

const env = Object.fromEntries(fs.readFileSync(path.resolve(RACINE, fichierEnv), 'utf8').split(/\r?\n/)
  .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
if (!env.SUPABASE_ACCESS_TOKEN) { console.error('SUPABASE_ACCESS_TOKEN absent du fichier d\'environnement'); process.exit(2); }

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let lentes = 0;
async function sql(query) {
  for (let essai = 1; ; essai++) {
    const debut = Date.now();
    try {
      const r = await fetch('https://api.supabase.com/v1/projects/ejqqqwudmizqisdkxohw/database/query', {
        method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
      });
      const corps = await r.json().catch(() => null);
      if (!r.ok) throw new Error(corps?.message ?? `HTTP ${r.status}`);
      lentes = Date.now() - debut > 15_000 ? lentes + 1 : 0;
      if (lentes >= 3) arreter('lecture de la base lente (plus de 15 s, trois fois de suite)');
      return corps;
    } catch (e) {
      if (essai >= 40) throw e; // réseau passager (ENOTFOUND vécu, coupures de plusieurs minutes) : 10 min de reprises
      await pause(15_000);
    }
  }
}

function arreter(raison) { console.error(`ARRÊT : ${raison}`); process.exit(1); }

const faits = new Set(fs.existsSync(fichierJournal)
  ? fs.readFileSync(fichierJournal, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.fait).map((e) => e.id)
  : []);
const etatDe = async (id) => (await sql(`select d.statut, d.generation_active, d.decoupage_version, d.nb_passages, d.enrichissement,
    t.statut texte, t.qualite->>'pagesNonTranscrites' non_transcrites
  from majordhome.rag_documents d left join majordhome.document_textes t on t.empreinte = d.empreinte where d.id = '${id}'`))[0];

const reste = liste.filter((d) => !faits.has(d.id));
console.log(`${liste.length} documents, ${liste.length - reste.length} déjà faits, ${reste.length} à faire (découpage v${DECOUPAGE.version}).`);
for (const [rang, doc] of reste.entries()) {
  if (plafondUsd !== null && depenseUsd + (doc.pages?.length ?? 0) * COUT_PAGE_DENSE_USD > plafondUsd) {
    arreter(`plafond de ${plafondUsd} $ : ${depenseUsd.toFixed(2)} $ dépensés, ${reste.length - rang} document(s) restant(s)`);
  }
  const avant = await etatDe(doc.id);
  if (!avant) arreter(`${doc.titre ?? doc.id} : document inconnu`);
  const debut = new Date();
  const args = ['scripts/documents/reprendre-document-commun.mjs', '--document', doc.id, '--env', fichierEnv,
    ...(doc.pages?.length ? ['--relire-pages', doc.pages.join(',')] : ['--garder-texte'])];
  // Trois essais : une coupure du réseau fait échouer la reprise sans message (vécu 2026-12-09). Rejouer est sans
  // risque : la reprise remet le même document en file, les pages à relire sont retirées une seule fois.
  let reprise;
  for (let essai = 1; essai <= 3; essai++) {
    reprise = spawnSync(process.execPath, args, { cwd: RACINE, encoding: 'utf8' });
    if (reprise.status === 0) break;
    if (essai < 3) await pause(60_000);
  }
  if (reprise.status !== 0) arreter(`${doc.titre} : reprise refusée — ${(reprise.stderr || reprise.stdout).trim().split('\n').at(-1)}`);
  console.log(`[${rang + 1}/${reste.length}] ${doc.titre} : remis en file${doc.pages?.length ? `, ${doc.pages.length} page(s) à relire par l'image` : ''}.`);

  let etat;
  for (;;) {
    await pause(30_000);
    etat = await etatDe(doc.id);
    if (etat.statut === 'echec' || etat.texte === 'echec' || etat.enrichissement === 'echec') {
      arreter(`${doc.titre} : échec (${JSON.stringify(etat)})`);
    }
    const [run] = await sql(`select max(extract(epoch from coalesce(fin, now()) - debut))::int s from majordhome.rag_ingestion_runs where debut >= '${debut.toISOString()}'`);
    if (run?.s > 140) arreter(`passage du cron de ${run.s} s`);
    if (etat.statut === 'pret' && etat.decoupage_version === DECOUPAGE.version
      && etat.generation_active !== avant.generation_active && etat.enrichissement === 'faite') break;
    if (Date.now() - debut.getTime() > maxMinutes * 60_000) arreter(`${doc.titre} : pas fini après ${maxMinutes} min (${JSON.stringify(etat)})`);
  }
  const [cout] = await sql(`select round(coalesce(sum(cout_usd), 0)::numeric, 3) usd from majordhome.ia_usages
    where created_at >= '${debut.toISOString()}' and usage in ('preparation_document', 'vecteurs_document', 'enrichissement_passages', 'identification_document')`);
  const ligne = { id: doc.id, titre: doc.titre, fait: true, minutes: Math.round((Date.now() - debut.getTime()) / 6000) / 10,
    pages: doc.pages?.length ?? 0, passages: etat.nb_passages, non_transcrites: Number(etat.non_transcrites ?? 0), usd: Number(cout?.usd ?? 0) };
  fs.appendFileSync(fichierJournal, `${JSON.stringify(ligne)}\n`);
  depenseUsd += ligne.usd;
  console.log(`  prêt : ${ligne.passages} passages, ${ligne.minutes} min, ${ligne.usd} $${ligne.non_transcrites ? `, ${ligne.non_transcrites} page(s) non transcrite(s)` : ''}.`);
}
console.log('TERMINÉ');
