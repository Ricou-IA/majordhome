#!/usr/bin/env node
// Indexer le stock d'une marque (documents COMMUNS en réserve, priorité 0) par PETITS LOTS : un lot est mis en file
// (priorité 1), le cron documents-ingestion le traite (copie commune, préparation, vecteurs, identification,
// enrichissement), et le lot suivant n'est lancé qu'une fois le précédent fini. Écrit après l'allègement de l'index du
// 2026-12-20 (docs/superpowers/plans/2026-12-20-alleger-index-rag.md) ; reindexer-un-par-un.mjs, lui, reprend des
// documents qui ont déjà leur copie commune.
//
// Ordre : notices, puis fiches techniques, puis procédures ; les plus petits fichiers d'abord. Un PDF de plus de
// --taille-max-mo est laissé de côté (la lecture d'un gros PDF fait tomber l'edge : notices Palazzetti, 2026-12-15).
// S'arrête au premier incident : cron en pause, passage du cron de plus de 140 s, lecture de la base lente, lot pas
// fini dans le délai, trois documents en échec, plafond de dépense atteint. Rejouable : le journal note chaque document
// fini ; un lot interrompu (documents encore en file) est repris en premier.
//
// node scripts/documents/indexer-par-lots.mjs --marque INVICTA --journal <jsonl> [--lot 5] [--lots N]
//   [--plafond-usd 30] [--taille-max-mo 8] [--max-minutes-lot 45] [--essai] [--env .env.local]
//   --lots : nombre de lots de cet appel (tous par défaut). --essai : liste ce qui serait fait, n'écrit rien.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECOUPAGE } from '../../src/lib/documents/reglages.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (nom) => { const i = process.argv.indexOf(nom); return i > 0 ? process.argv[i + 1] : undefined; };
const marque = arg('--marque');
const fichierJournal = arg('--journal');
const lot = Number(arg('--lot') ?? 5);
const lots = arg('--lots') === undefined ? Infinity : Number(arg('--lots'));
const plafondUsd = Number(arg('--plafond-usd') ?? 30);
const tailleMaxMo = Number(arg('--taille-max-mo') ?? 8);
const maxMinutesLot = Number(arg('--max-minutes-lot') ?? 45);
const essai = process.argv.includes('--essai');
if (!/^[A-Za-z0-9 _-]{2,40}$/.test(marque ?? '') || !fichierJournal || !(Number.isInteger(lot) && lot >= 1 && lot <= 10)
  || !(lots >= 1) || !(plafondUsd > 0) || !(tailleMaxMo > 0) || !(maxMinutesLot > 0)) {
  console.error('Usage : --marque <marque> --journal <jsonl> [--lot 1..10] [--lots N] [--plafond-usd 30] [--taille-max-mo 8] [--essai]');
  process.exit(2);
}

const env = Object.fromEntries(fs.readFileSync(path.resolve(RACINE, arg('--env') ?? '.env.local'), 'utf8').split(/\r?\n/)
  .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
if (!env.SUPABASE_ACCESS_TOKEN) { console.error('SUPABASE_ACCESS_TOKEN absent du fichier d\'environnement'); process.exit(2); }

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Arrêt sans process.exit : sous Windows, quitter pendant que fetch ferme ses connexions fait planter Node (vécu le
// 2026-12-20, « UV_HANDLE_CLOSING », code 127) ; l'erreur remonte au bloc final, qui pose le code de sortie.
class Arret extends Error {}
function arreter(raison) { throw new Arret(raison); }
let lentes = 0;
async function sql(query) {
  for (let essaiSql = 1; ; essaiSql++) {
    const debut = Date.now();
    let corps;
    try {
      const r = await fetch('https://api.supabase.com/v1/projects/ejqqqwudmizqisdkxohw/database/query', {
        method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
      });
      corps = await r.json().catch(() => null);
      if (!r.ok) throw new Error(corps?.message ?? `HTTP ${r.status}`);
    } catch (e) {
      if (essaiSql >= 40) throw e; // coupure du réseau passagère : 10 min de reprises
      await pause(15_000);
      continue;
    }
    lentes = Date.now() - debut > 15_000 ? lentes + 1 : 0;
    if (lentes >= 3) arreter('lecture de la base lente (plus de 15 s, trois fois de suite)');
    return corps;
  }
}
const litteral = (s) => `'${String(s).replace(/'/g, "''")}'`;

const journal = fs.existsSync(fichierJournal)
  ? fs.readFileSync(fichierJournal, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : [];
const dejaVus = new Set(journal.filter((e) => e.id).map((e) => e.id));
let echecs = journal.filter((e) => e.etat === 'echec').length;
let depenseUsd = journal.filter((e) => e.lot && e.usd !== undefined && !e.id).reduce((s, e) => s + e.usd, 0);
const noter = (ligne) => fs.appendFileSync(fichierJournal, `${JSON.stringify(ligne)}\n`);

async function executer() {
// Stock de la marque : en réserve (priorité 0), ou déjà en file (lot interrompu, appareil ouvert) et pas fini.
const stock = await sql(`select d.id, left(d.titre, 70) titre, d.document_type type, d.priorite, max(ed.file_size) octets
  from majordhome.rag_documents d
  left join majordhome.rag_sources s on s.rag_document_id = d.id and s.source_type = 'equipment_document'
  left join majordhome.equipment_documents ed on ed.id = s.source_id
  where d.couche = 'commune' and upper(btrim(d.marque)) = upper(${litteral(marque)})
    and ((d.statut = 'en_attente' and d.priorite = 0 and coalesce(d.erreur, '') <> 'retire_de_l_index')
      or (d.statut in ('en_attente', 'en_cours') and d.priorite >= 1))
  group by 1, 2, 3, 4
  order by (d.priorite >= 1) desc, case d.document_type when 'notice' then 0 when 'fiche_technique' then 1 else 2 end,
    max(ed.file_size) nulls last, d.id`);
const trop = stock.filter((d) => d.octets > tailleMaxMo * 1e6);
const aFaire = stock.filter((d) => !dejaVus.has(d.id) && !(d.octets > tailleMaxMo * 1e6));
console.log(`${marque} : ${stock.length} document(s) en stock, ${aFaire.length} à faire par lots de ${lot}, `
  + `${trop.length} de plus de ${tailleMaxMo} Mo laissé(s) de côté, ${dejaVus.size} déjà au journal (découpage v${DECOUPAGE.version}).`);
if (essai) {
  console.table(aFaire.slice(0, 15).map((d) => ({ titre: d.titre, type: d.type, mo: d.octets ? Math.round(d.octets / 1e5) / 10 : null })));
  console.log(`Trop gros : ${trop.map((d) => `${d.titre} (${Math.round(d.octets / 1e6)} Mo)`).join(' ; ') || 'aucun'}`);
  return;
}
const [cron] = await sql(`select bool_or(active) actif from cron.job where jobname = 'documents-ingestion'`);
if (cron?.actif !== true) arreter('le cron documents-ingestion est en pause : rien ne traiterait le lot');

const etats = async (ids) => sql(`select d.id, d.statut, d.decoupage_version, d.nb_passages, d.enrichissement, d.erreur,
    t.nb_pages, t.qualite->>'pagesEtrangeres' etrangeres, t.qualite->>'pagesNonTranscrites' non_transcrites
  from majordhome.rag_documents d left join majordhome.document_textes t on t.empreinte = d.empreinte and t.portee = 'commun'
  where d.id in (${ids.map(litteral).join(', ')})`);
const finDe = (e) => {
  if (e.statut === 'echec' || e.enrichissement === 'echec') return 'echec';
  if (e.statut === 'doublon') return 'doublon';
  if (e.statut === 'pret' && e.decoupage_version === DECOUPAGE.version && (e.enrichissement === 'faite' || e.nb_passages === 0)) return 'pret';
  return null;
};

for (let k = 0, n = 0; k < aFaire.length && n < lots; k += lot, n += 1) {
  if (depenseUsd >= plafondUsd) arreter(`plafond de ${plafondUsd} $ atteint (${depenseUsd.toFixed(2)} $)`);
  const docs = aFaire.slice(k, k + lot);
  const ids = docs.map((d) => d.id);
  const debut = new Date();
  await sql(`update majordhome.rag_documents set priorite = greatest(priorite, 1), updated_at = now()
    where id in (${ids.map(litteral).join(', ')}) and statut = 'en_attente' and couche = 'commune'`);
  console.log(`lot ${n + 1} (${k + 1}-${k + docs.length} / ${aFaire.length}) mis en file : ${docs.map((d) => d.titre).join(' | ')}`);
  const finis = new Map();
  for (;;) {
    await pause(30_000);
    for (const e of await etats(ids)) {
      const fin = finDe(e);
      if (!fin || finis.has(e.id)) continue;
      const d = docs.find((x) => x.id === e.id);
      const ligne = { id: e.id, titre: d.titre, type: d.type, etat: fin, passages: e.nb_passages, pages: e.nb_pages,
        etrangeres: Number(e.etrangeres ?? 0), non_transcrites: Number(e.non_transcrites ?? 0), erreur: fin === 'echec' ? e.erreur : undefined,
        minutes: Math.round((Date.now() - debut.getTime()) / 6000) / 10 };
      finis.set(e.id, ligne); noter(ligne);
      console.log(`  ${fin} : ${d.titre} — ${ligne.passages ?? 0} passages, ${ligne.pages ?? '?'} pages dont ${ligne.etrangeres} étrangère(s), ${ligne.minutes} min${ligne.erreur ? ` (${ligne.erreur})` : ''}`);
      if (fin === 'echec') echecs += 1;
    }
    if (echecs >= 3) arreter(`${echecs} documents en échec : voir le journal`);
    const [run] = await sql(`select max(extract(epoch from coalesce(fin, now()) - debut))::int s from majordhome.rag_ingestion_runs where debut >= '${debut.toISOString()}'`);
    if (run?.s > 140) arreter(`passage du cron de ${run.s} s`);
    if (finis.size === ids.length) break;
    if (Date.now() - debut.getTime() > maxMinutesLot * 60_000) {
      arreter(`lot ${n + 1} pas fini après ${maxMinutesLot} min (${ids.length - finis.size} document(s) en cours, restés en file)`);
    }
  }
  const [cout] = await sql(`select round(coalesce(sum(cout_usd), 0)::numeric, 3) usd from majordhome.ia_usages
    where created_at >= '${debut.toISOString()}' and usage in ('preparation_document', 'vecteurs_document', 'enrichissement_passages', 'identification_document')`);
  const usd = Number(cout?.usd ?? 0);
  depenseUsd += usd;
  const minutes = Math.round((Date.now() - debut.getTime()) / 6000) / 10;
  noter({ lot: n + 1, documents: ids.length, minutes, usd });
  console.log(`lot ${n + 1} fini en ${minutes} min, ${usd} $ (total ${depenseUsd.toFixed(2)} $)`);
  await pause(60_000);
}
console.log('TERMINÉ');
}

try {
  await executer();
} catch (e) {
  console.error(e instanceof Arret ? `ARRÊT : ${e.message}` : e);
  process.exitCode = 1;
}
