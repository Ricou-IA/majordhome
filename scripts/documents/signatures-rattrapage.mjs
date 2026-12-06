// scripts/documents/signatures-rattrapage.mjs — pose la signature du texte des documents communs « prêts » qui n'en ont pas.
//
//   node scripts/documents/signatures-rattrapage.mjs --essai      (lecture seule : rien n'est écrit)
//   node scripts/documents/signatures-rattrapage.mjs              (pose par public.rag_document_signature_poser)
//
// Lecture par lots de 20 documents (ordre stable par identifiant), jamais tous les textes d'un coup.
// En essai, « déjà prise » = deux documents du jeu calculé qui portent la même signature (rien n'est écrit).
// En essai, le filtre « signature IS NULL » est omis : la colonne n'existe qu'après la migration 20261211_1.
// Aucun secret affiché.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signatureTexte } from '../../src/lib/documents/signature.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const arreter = (m) => { console.error(`Erreur : ${m}`); process.exit(1); };
if (argv.includes('--help') || argv.includes('-h')) {
  console.log('node scripts/documents/signatures-rattrapage.mjs [--essai] [--env .env.local] [--ref <project_ref>]');
  process.exit(0);
}
const ESSAI = argv.includes('--essai');
const LOT = 20;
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

async function sql(requete) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: requete }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`API de management ${r.status} : ${corps.slice(0, 300).split(TOKEN).join('***')}`);
  return JSON.parse(corps);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let derniere = null;
let arretTotal = false;
let lus = 0, calculees = 0, sansSignature = 0, posees = 0, dejaPrises = 0, erreurs = 0;
const vues = new Map(); // signature → premier document du jeu

for (;;) {
  const lignes = await sql(`SELECT d.id, t.pages
FROM majordhome.rag_documents d
JOIN majordhome.document_textes t ON t.empreinte = d.empreinte AND t.portee = 'commun' AND t.statut = 'pret'
WHERE d.couche = 'commune' AND d.statut = 'pret'${ESSAI ? '' : ' AND d.signature IS NULL'}
  ${derniere ? `AND d.id > '${derniere}'::uuid` : ''}
ORDER BY d.id
LIMIT ${LOT}`);
  if (!lignes.length) break;
  for (const l of lignes) {
    if (!UUID.test(l.id)) { console.error('Erreur : identifiant de document inattendu, arrêt'); erreurs += 1; arretTotal = true; break; }
    lus += 1;
    const pages = typeof l.pages === 'string' ? JSON.parse(l.pages) : l.pages;
    const signature = await signatureTexte(Array.isArray(pages) ? pages : []);
    if (!signature) { sansSignature += 1; continue; }
    calculees += 1;
    if (ESSAI) {
      if (vues.has(signature)) dejaPrises += 1; else vues.set(signature, l.id);
      continue;
    }
    try {
      const rep = await sql(`SELECT public.rag_document_signature_poser('${l.id}'::uuid, '${signature}') AS pose`);
      if (rep[0]?.pose === true) posees += 1; else dejaPrises += 1;
    } catch (e) { erreurs += 1; console.error(`Document ${l.id.slice(0, 8)} : ${e.message}`); }
  }
  if (arretTotal) break;
  derniere = lignes[lignes.length - 1].id;
  if (lignes.length < LOT) break;
}

console.log(`${ESSAI ? 'ESSAI (rien d\'écrit)' : 'Rattrapage'} :`);
console.log(`  documents lus                 ${lus}`);
console.log(`  signatures calculées          ${calculees}`);
console.log(`  sans signature (< 500 car.)   ${sansSignature}`);
if (ESSAI) console.log(`  doublons dans le jeu calculé  ${dejaPrises}  (= « déjà prise »)`);
else {
  console.log(`  posées                        ${posees}`);
  console.log(`  déjà prises                   ${dejaPrises}`);
  console.log(`  erreurs                       ${erreurs}`);
}
if (erreurs) process.exitCode = 1;
