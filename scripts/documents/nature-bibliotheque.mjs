// Nature des documents d'une bibliothèque de métier déjà déposée (rattrapage, 20261213_1) : métiers, niveau d'autorité,
// référence et édition, calculés par la règle unique natureDeBibliotheque (src/lib/documents/natureDocument.js) à
// partir du titre de chaque document commun de la source. Un dépôt (depot-editeur.mjs --profil bibliotheque) les pose
// lui-même ; ce script sert aux documents déposés avant.
//
// Usage :
//   node scripts/documents/nature-bibliotheque.mjs --source batipedia [--env .env.local] [--ref ejqqqwudmizqisdkxohw]
//
// Lecture seule : écrit un SQL REJOUABLE (scripts/documents/out/nature-<source>-<date>.sql), un appel à
// public.rag_document_nature_poser par document, à appliquer ensuite (essai-en-prod.mjs pour l'essai annulé, puis
// l'API de management sur le oui d'Eric). Rien n'est réindexé : la nature ne touche ni passages ni vecteurs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { natureDeBibliotheque } from '../../src/lib/documents/natureDocument.js';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const option = (nom, defaut = null) => { const i = args.indexOf(nom); return i >= 0 ? args[i + 1] : defaut; };
const SOURCE = option('--source');
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ENV = path.resolve(RACINE, option('--env', '.env.local'));
if (!SOURCE || !/^[a-z0-9_-]{2,40}$/i.test(SOURCE)) { console.error('Usage : nature-bibliotheque.mjs --source <nom>'); process.exit(2); }

const jeton = (fs.readFileSync(ENV, 'utf8').split(/\r?\n/).find((l) => l.startsWith('SUPABASE_ACCESS_TOKEN=')) || '')
  .slice('SUPABASE_ACCESS_TOKEN='.length).replace(/^["']|["']$/g, '').trim();
if (!jeton) { console.error(`SUPABASE_ACCESS_TOKEN absent de ${path.basename(ENV)}`); process.exit(2); }

const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: `SELECT id, titre FROM majordhome.rag_documents
    WHERE couche = 'commune' AND indice->>'source' = '${SOURCE}' AND statut IS DISTINCT FROM 'doublon' ORDER BY titre LIMIT 2000` }),
});
if (!r.ok) { console.error(`API de management ${r.status} : ${(await r.text()).slice(0, 300)}`); process.exit(1); }
const docs = await r.json();
if (!docs.length) { console.error(`aucun document commun de la source « ${SOURCE} »`); process.exit(1); }

const lit = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const lignes = [];
const bilan = { documents: docs.length, autorite: {}, avec_reference: 0, transversaux: 0 };
for (const d of docs) {
  const n = natureDeBibliotheque(d.titre);
  bilan.autorite[n.autorite] = (bilan.autorite[n.autorite] ?? 0) + 1;
  if (n.reference) bilan.avec_reference++;
  if (!n.metiers.length) bilan.transversaux++;
  lignes.push(`SELECT public.rag_document_nature_poser(${lit(d.id)}::uuid, ARRAY[${n.metiers.map(lit).join(', ')}]::text[], `
    + `${n.autorite}::smallint, ${lit(n.reference)}, ${lit(n.edition)});`);
}
const date = new Date().toISOString().slice(0, 10);
const sortie = path.join(RACINE, 'scripts', 'documents', 'out');
fs.mkdirSync(sortie, { recursive: true });
const fichier = path.join(sortie, `nature-${SOURCE}-${date}.sql`);
fs.writeFileSync(fichier, `-- Nature des documents de la bibliothèque « ${SOURCE} » (${docs.length}), générée le ${date} par `
  + `scripts/documents/nature-bibliotheque.mjs. Rejouable.\n${lignes.join('\n')}\n`, 'utf8');
console.log(JSON.stringify(bilan, null, 2));
console.log(`SQL : ${path.relative(RACINE, fichier)}`);
