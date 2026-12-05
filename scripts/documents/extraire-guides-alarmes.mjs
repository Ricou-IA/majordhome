// scripts/documents/extraire-guides-alarmes.mjs — extraits d'un guide des alarmes, en LECTURE SEULE, pour écrire à la
// main scripts/documents/data/reference-alarmes-<marque>.json (tranche 3, enrichissement des passages, spec § 5.1).
//
//   node scripts/documents/extraire-guides-alarmes.mjs --env .env.local --titre "<titre ou partie du titre>"
//
// Un document à la fois, choisi par son titre parmi les documents COMMUNS (recherche bornée à 10 candidats) : plusieurs
// candidats ⇒ la liste est affichée et rien n'est lu ; un seul (ou un titre exact) ⇒ ses passages de la génération
// active, niveau 1, dans l'ordre, 60 au plus. Sortie : scripts/documents/out/guide-<titre>.md (dossier gitignoré).
// Lecture par l'API de management (SUPABASE_ACCESS_TOKEN du fichier env) ; toute requête autre qu'un SELECT est refusée.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const arreter = (message) => { console.error(`Erreur : ${message}`); process.exit(1); };

const MAX_PASSAGES = 60;
const MAX_CANDIDATS = 10;
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));
const TITRE = (option('--titre') ?? '').trim();
const SORTIE = path.resolve(RACINE, 'scripts/documents/out');
if (!TITRE) arreter('--titre "<titre>" requis');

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
if (!TOKEN) arreter(`SUPABASE_ACCESS_TOKEN absent (${path.basename(ENV_FICHIER)}) : lecture impossible`);

const texte = (s) => `'${String(s).replace(/'/g, "''")}'`;
const motif = (s) => texte(`%${String(s).replace(/[\\%_]/g, (c) => `\\${c}`)}%`);

/** Une seule instruction SELECT, sans mot d'écriture : tout le reste est refusé avant l'envoi. */
async function sql(requete) {
  const r0 = requete.trim().replace(/;\s*$/, '');
  if (!/^SELECT\b/i.test(r0) || r0.includes(';')
    || /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|CREATE|COPY|CALL|DO|SET|RESET|LOCK|VACUUM|NOTIFY)\b/i.test(r0)) {
    throw new Error('requête refusée : lecture seule (un SELECT)');
  }
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: r0 }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`API de management ${r.status} : ${corps.slice(0, 300).replace(TOKEN, '***')}`);
  return JSON.parse(corps);
}

async function principal() {
const candidats = await sql(`SELECT id, titre, document_type, marque, statut, generation_active, nb_passages
FROM majordhome.rag_documents
WHERE couche = 'commune' AND titre ILIKE ${motif(TITRE)}
ORDER BY (lower(titre) = lower(${texte(TITRE)})) DESC, titre
LIMIT ${MAX_CANDIDATS}`);
console.log(`Requête 1 (documents) : ${candidats.length} ligne(s)`);
const exact = candidats.filter((d) => d.titre.toLowerCase() === TITRE.toLowerCase());
const choisis = exact.length === 1 ? exact : candidats;
if (choisis.length !== 1) {
  console.log(choisis.length === 0 ? 'Aucun document commun pour ce titre.' : 'Plusieurs documents : précisez le titre.');
  for (const d of candidats) console.log(`  - ${d.titre} (${d.document_type}, ${d.statut}, ${d.nb_passages ?? 0} passages)`);
  return choisis.length === 0 ? 1 : 0;
}
const doc = choisis[0];
if (doc.statut !== 'pret') { console.error(`Erreur : « ${doc.titre} » n'est pas prêt (${doc.statut})`); return 1; }

const passages = await sql(`SELECT ordre, page_debut, page_fin, titre_section, contenu
FROM majordhome.rag_passages
WHERE document_id = ${texte(doc.id)}::uuid AND generation = ${Number(doc.generation_active)} AND niveau = 1
ORDER BY ordre
LIMIT ${MAX_PASSAGES}`);
console.log(`Requête 2 (passages) : ${passages.length} ligne(s)`);

const nom = doc.titre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
fs.mkdirSync(SORTIE, { recursive: true });
const fichier = path.join(SORTIE, `guide-${nom}.md`);
const lignes = [`# ${doc.titre}`, '', `Type : ${doc.document_type} · marque : ${doc.marque ?? '—'} · passages lus : ${passages.length}`
  + (Number(doc.nb_passages) > passages.length ? ` sur ${doc.nb_passages} (borné à ${MAX_PASSAGES})` : ''), ''];
for (const p of passages) {
  const pages = p.page_debut === p.page_fin ? `p. ${p.page_debut}` : `p. ${p.page_debut}-${p.page_fin}`;
  lignes.push(`## Passage ${p.ordre} · ${pages}${p.titre_section ? ` · ${p.titre_section}` : ''}`, '', p.contenu, '');
}
fs.writeFileSync(fichier, lignes.join('\n'), 'utf8');
console.log(`Écrit : ${path.relative(RACINE, fichier)}`);
return 0;
}

// process.exitCode plutôt que process.exit : sous Windows, sortir avec une requête fetch encore ouverte fait planter libuv.
try {
  process.exitCode = await principal();
} catch (e) {
  console.error(`Erreur : ${e.message}`);
  process.exitCode = 1;
}
