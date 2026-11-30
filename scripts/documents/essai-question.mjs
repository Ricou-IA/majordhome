// scripts/documents/essai-question.mjs — une question libre posée à la recherche de l'outil Documents (lecture seule).
// Même chemin que le banc (banc-recherche.mjs) : vecteur par l'edge documents-ingestion (`vectoriser_question`, garde
// MDH_IMPORT_SECRET de .env.local), puis rag_rechercher au nom d'un administrateur de l'entreprise.
//
//   node scripts/documents/essai-question.mjs "comment raccorder un thermostat externe" [--mots-seuls] [--nombre 5]
//        [--modele-appareil <equipment_model_id>] [--org <org CORE>] [--ref <project_ref>] [--env .env.local]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extraireTermes, requeteMots } from '../../src/lib/documents/motsCles.js';
import { MODELE_VECTEURS_ACTIF, RECHERCHE } from '../../src/lib/documents/reglages.js';
import { sqlRecherche } from './banc-recherche-regles.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => { const i = argv.indexOf(nom); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut; };
const question = argv.find((a, i) => !a.startsWith('--') && (i === 0 || !argv[i - 1].startsWith('--') || argv[i - 1] === '--mots-seuls'));
if (!question) { console.error('Usage : essai-question.mjs "<question>" [--mots-seuls] [--nombre 5] [--modele-appareil <id>]'); process.exit(2); }
const MOTS_SEULS = argv.includes('--mots-seuls');
const NOMBRE = Number(option('--nombre', '5'));
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ORG = option('--org', '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1');
const env = Object.fromEntries(fs.readFileSync(path.resolve(RACINE, option('--env', '.env.local')), 'utf8').split(/\r?\n/)
  .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
if (!env.SUPABASE_ACCESS_TOKEN) { console.error('SUPABASE_ACCESS_TOKEN absent'); process.exit(2); }
if (!MOTS_SEULS && !env.MDH_IMPORT_SECRET) { console.error('MDH_IMPORT_SECRET absent (ou --mots-seuls)'); process.exit(2); }

async function sql(requete) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: requete }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`API de management ${r.status} : ${corps.slice(0, 400)}`);
  return JSON.parse(corps);
}

const admin = (await sql(`SELECT om.user_id FROM core.organization_members om WHERE om.org_id = '${ORG.toLowerCase()}'::uuid AND om.role = 'org_admin' AND om.status = 'active' ORDER BY om.created_at LIMIT 1`))[0]?.user_id;
if (!admin) { console.error('aucun administrateur actif'); process.exit(1); }

const debut = performance.now();
let vecteur = null;
if (!MOTS_SEULS) {
  const r = await fetch(`https://${REF}.supabase.co/functions/v1/documents-ingestion`, {
    method: 'POST', headers: { Authorization: `Bearer ${env.MDH_IMPORT_SECRET}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'vectoriser_question', question }),
  });
  const corps = await r.text();
  if (!r.ok) { console.error(`vectoriser_question ${r.status} : ${corps.slice(0, 200)}`); process.exit(1); }
  vecteur = JSON.parse(corps).vecteur;
}
const mots = requeteMots(extraireTermes(question));
const lignes = await sql(sqlRecherche({
  userId: admin, orgId: ORG, modele: MODELE_VECTEURS_ACTIF.cle, vecteur, requeteMots: mots, nombre: NOMBRE,
  equipmentModelId: option('--modele-appareil'), poidsCommune: 1, seuil: RECHERCHE.seuil,
}));
console.log(`« ${question} » — mots : ${mots || '(aucun)'} — ${MOTS_SEULS ? 'mots seuls' : 'vecteurs + mots'} — ${lignes.length} passage(s) en ${Math.round(performance.now() - debut)} ms`);
for (const [i, l] of lignes.entries()) {
  console.log(`${i + 1}. ${l.titre} p. ${l.page_debut}${l.page_fin !== l.page_debut ? `-${l.page_fin}` : ''} [${l.provenance}] similarité ${l.similarite == null ? '—' : Number(l.similarite).toFixed(2)} score ${Number(l.score).toFixed(4)}`);
  console.log(`   ${String(l.extrait ?? '').replace(/\s+/g, ' ').slice(0, 150)}`);
}
