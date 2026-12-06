// scripts/documents/sante.mjs — santé du RAG : affiche `select public.rag_sante()`, un compteur par ligne.
//
//   node scripts/documents/sante.mjs [--env .env.local] [--ref <project_ref>]
//
// Lecture seule. Un compteur d'anomalie au-dessus de 0 est précédé de ⚠. Aucun secret affiché.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const arreter = (m) => { console.error(`Erreur : ${m}`); process.exit(1); };
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));

function lireEnv(fichier) {
  const env = {};
  if (!fs.existsSync(fichier)) return env;
  for (const ligne of fs.readFileSync(fichier, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(ligne);
    if (m && !ligne.trimStart().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN || lireEnv(ENV_FICHIER).SUPABASE_ACCESS_TOKEN || '';
if (!TOKEN) arreter(`SUPABASE_ACCESS_TOKEN absent (${path.basename(ENV_FICHIER)})`);

// Compteurs d'anomalie : tout ce qui est au-dessus de 0 est signalé.
const ANOMALIES = ['sans_source', 'textes_identiques', 'echecs_preparation', 'echecs_identification', 'echecs_enrichissement', 'cartes_alarmes_sans_modele'];

const ARRET = Symbol('arret');
const echec = (m) => { console.error(`Erreur : ${m}`); process.exitCode = 1; throw ARRET; };
try {
const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: 'select public.rag_sante() as sante' }),
});
const corps = await r.text();
if (!r.ok) {
  const msg = corps.slice(0, 300).split(TOKEN).join('***');
  if (/rag_sante/.test(msg) && /(does not exist|n'existe pas|Could not find)/i.test(msg)) {
    echec('public.rag_sante() n\'existe pas : la migration 20261211_1 n\'est pas appliquée en production');
  }
  echec(`API de management ${r.status} : ${msg}`);
}
let sante = JSON.parse(corps)[0]?.sante;
if (typeof sante === 'string') sante = JSON.parse(sante);
if (!sante || typeof sante !== 'object') echec('réponse inattendue de rag_sante()');

const aplatir = (obj, prefixe = '') => Object.entries(obj).flatMap(([k, v]) =>
  v && typeof v === 'object' && !Array.isArray(v) ? aplatir(v, `${prefixe}${k}.`) : [[`${prefixe}${k}`, v]]);
for (const [cle, valeur] of aplatir(sante)) {
  const anomalie = ANOMALIES.includes(cle.split('.').pop()) && Number(valeur) > 0;
  console.log(`${anomalie ? '⚠ ' : '  '}${cle.padEnd(36)} ${typeof valeur === 'object' ? JSON.stringify(valeur) : valeur}`);
}
} catch (e) { if (e !== ARRET) throw e; }
