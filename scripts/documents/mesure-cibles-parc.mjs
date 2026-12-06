// scripts/documents/mesure-cibles-parc.mjs — mesure, en LECTURE SEULE, de ce que la recherche par cibles ferait du parc
// installé d'une organisation : pour chaque couple marque / modèle saisi sur les appareils des clients, le nombre
// d'appareils, la référence commune résolue (ou « non reconnu ») et le nombre de documents communs portant une cible
// POSÉE, comptés par la VRAIE fonction `majordhome.rag_documents_par_cibles` (niveau le plus précis, série, fiche modèle
// d'abord) appelée côté base sur un client représentatif : aucun identifiant n'en sort.
// Mesure aussi, par marque, les documents communs dont le niveau le plus précis est la MARQUE SEULE, et leurs types : une
// notice ou une vue éclatée listée là ne répond jamais par sa marque (20261209_1) ; son modèle manque à la référence, il
// faut un alias ou un modèle de plus avant d'aller plus loin (mise en service, étape 5).
//
//   node scripts/documents/mesure-cibles-parc.mjs --help
//   node scripts/documents/mesure-cibles-parc.mjs --env .env.local [--org <org CORE>] [--marque edilkamin] [--out <dossier>]
//
// À lancer APRÈS la mise en service des migrations 20261209_* (ref_modele_de_texte, rag_cibles_appareil) : tant
// qu'elles ne sont pas en production, la mesure s'arrête sur l'erreur de la base. Rien n'est écrit. Aucun identifiant de
// client ni jeton dans le rapport ni dans la console. Lecture de la base par pages de 500 appareils au plus (une
// requête bornée par page, ordre stable par identifiant d'appareil), jamais une table entière d'un coup.
// Rapport : scripts/documents/out/ (dossier gitignoré).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sqlCouples, sqlMarqueSeule, resumeMarqueSeule } from './mesure-cibles-regles.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const arreter = (message) => { console.error(`Erreur : ${message}`); process.exit(1); };

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Mesure de la recherche par cibles sur le parc installé (lecture seule).

  node scripts/documents/mesure-cibles-parc.mjs --env .env.local [--org <org CORE>] [--marque edilkamin] [--out <dossier>] [--ref <project_ref>]

  --env     fichier d'environnement portant SUPABASE_ACCESS_TOKEN (défaut .env.local)
  --org     organisation CORE (défaut Mayer)
  --marque  ne mesure que cette marque (comparée par ref_cle_nom des deux côtés)
  --out     dossier du rapport (défaut scripts/documents/out)

Dépend des migrations 20261209_* : à ne lancer qu'après leur mise en service.`);
  process.exit(0);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 500;
const LOT_COUPLES = 40;
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ORG = option('--org', '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'); // org CORE de Mayer
const MARQUE = option('--marque');
const SORTIE = path.resolve(RACINE, option('--out', 'scripts/documents/out'));
if (!UUID.test(ORG)) arreter('--org doit être un identifiant d\'organisation');
if (MARQUE !== null && !MARQUE.trim()) arreter('--marque est vide');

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
if (!TOKEN) arreter(`SUPABASE_ACCESS_TOKEN absent (${path.basename(ENV_FICHIER)}) : lecture de la base impossible`);

const texte = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Même appel que scripts/documents/banc-recherche.mjs (API de management, lecture). Aucun module commun exporté.
async function sql(requete) {
  // Le contrôle ignore le contenu des chaînes : un modèle saisi au parc peut s'appeler « Insert 70 » (insert de cheminée).
  const horsChaines = requete.replace(/'(?:[^']|'')*'/g, "''");
  if (!/^\s*(SELECT|WITH)\b/i.test(horsChaines) || /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|CREATE)\b/i.test(horsChaines)) {
    throw new Error('requête refusée : lecture seule (SELECT / WITH)');
  }
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: requete }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`API de management ${r.status} : ${corps.slice(0, 300).replace(TOKEN, '***')}`);
  return JSON.parse(corps);
}

// ------------------------------------------------------------------------------ 1. le parc, par pages de 500
const couples = new Map(); // clé « marque|modele » → { marque, modele, appareils }
let derniere = null;
let pages = 0;
let appareilsLus = 0;
for (;;) {
  const lignes = await sql(`SELECT e.id, e.brand, e.model,
       majordhome.ref_cle_nom(e.brand) AS cle_marque, majordhome.ref_cle_nom(e.model) AS cle_modele
FROM majordhome.equipments e
JOIN majordhome.clients c ON c.project_id = e.project_id
WHERE c.org_id = '${ORG.toLowerCase()}'::uuid
  ${derniere ? `AND e.id > '${derniere}'::uuid` : ''}
  ${MARQUE ? `AND majordhome.ref_cle_nom(e.brand) = majordhome.ref_cle_nom(${texte(MARQUE)})` : ''}
ORDER BY e.id
LIMIT ${PAGE}`);
  pages += 1;
  appareilsLus += lignes.length;
  for (const l of lignes) {
    const cle = `${l.cle_marque}|${l.cle_modele}`;
    const c = couples.get(cle) ?? { marque: String(l.brand ?? '').trim(), modele: String(l.model ?? '').trim(), appareils: 0 };
    c.appareils += 1;
    couples.set(cle, c);
  }
  if (lignes.length < PAGE) break;
  derniere = lignes[lignes.length - 1].id;
}

// ------------------------------------------------------- 2. référence résolue et documents par cibles posées, par lots
const liste = [...couples.values()].sort((a, b) => b.appareils - a.appareils || a.marque.localeCompare(b.marque) || a.modele.localeCompare(b.modele));
const resultats = [];
for (let i = 0; i < liste.length; i += LOT_COUPLES) {
  const lot = liste.slice(i, i + LOT_COUPLES);
  const lignes = await sql(sqlCouples({ orgId: ORG, couples: lot }));
  for (const l of lignes) resultats.push({ ...lot[l.n], ref: l.ref ?? null, isole: l.isole === true, documents: l.ref ? Number(l.documents ?? 0) : 0 });
}

// --------------------------------------------- 3. documents communs de marque seule, par marque et par type (agrégats)
const marqueSeule = resumeMarqueSeule(await sql(sqlMarqueSeule({ marque: MARQUE })));

// -------------------------------------------------------------------------------------------------------- le rapport
const cellule = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const reconnus = resultats.filter((r) => r.ref);
const sommeAppareils = (xs) => xs.reduce((s, r) => s + r.appareils, 0);
const maintenant = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const horodatage = `${maintenant.getFullYear()}-${p2(maintenant.getMonth() + 1)}-${p2(maintenant.getDate())}-${p2(maintenant.getHours())}${p2(maintenant.getMinutes())}`;
const rapport = [
  `# Recherche par cibles : mesure sur le parc — ${horodatage}`,
  '',
  `Organisation ${ORG.toLowerCase()}${MARQUE ? ` · marque « ${MARQUE} »` : ''} · lecture seule, ${pages} page(s) de ${PAGE} appareils au plus.`,
  '',
  `- Appareils lus : ${appareilsLus}, en ${resultats.length} couple(s) marque / modèle.`,
  `- Référence reconnue : ${sommeAppareils(reconnus)} appareil(s) sur ${appareilsLus} (${reconnus.length} couple(s) sur ${resultats.length}).`,
  `- Reconnus mais sans aucun document par cibles posées : ${sommeAppareils(reconnus.filter((r) => r.documents === 0))} appareil(s).`,
  '- « Documents » = résultat de `rag_documents_par_cibles` (statut posee) pour un client représentatif du couple, calculé côté base. Si le client a plusieurs appareils, la fonction les évalue aussi : le nombre est alors un majorant (colonne « Client isolé » = non).',
  '',
  '| Marque saisie | Modèle saisi | Appareils | Référence résolue | Documents (rag_documents_par_cibles) | Client isolé |',
  '|---|---|---|---|---|---|',
  ...resultats.map((r) => `| ${cellule(r.marque)} | ${cellule(r.modele)} | ${r.appareils} | ${r.ref ? cellule(r.ref) : 'non reconnu'} | ${r.ref ? r.documents : '—'} | ${r.isole ? 'oui' : 'non'} |`),
  '',
  '## Documents communs de marque seule',
  '',
  'Documents de la couche commune dont la cible la plus précise (non rejetée) est la marque. Une procédure, un bulletin ou une fiche technique répondent à tout appareil de la marque ; une notice ou une vue éclatée ne répondent jamais par la marque : leur modèle manque à la référence (alias ou modèle à ajouter).',
  '',
  `- Notices et vues éclatées à rattacher à un modèle : ${marqueSeule.aRevoir}.`,
  '',
  '| Marque (référence) | Documents | Types | Notices et vues éclatées |',
  '|---|---|---|---|',
  ...marqueSeule.marques.map((m) => `| ${cellule(m.marque)} | ${m.documents} | ${cellule(m.types)} | ${m.aRevoir} |`),
  '',
].join('\n');

fs.mkdirSync(SORTIE, { recursive: true });
const fichier = path.join(SORTIE, `mesure-cibles-parc-${horodatage}.md`);
fs.writeFileSync(fichier, rapport, 'utf8');
console.log(`${appareilsLus} appareil(s), ${resultats.length} couple(s), ${reconnus.length} reconnu(s).`);
console.log(`Marque seule : ${marqueSeule.marques.length} marque(s), ${marqueSeule.aRevoir} notice(s) ou vue(s) éclatée(s) à rattacher à un modèle.`);
console.log(`Rapport : ${path.relative(RACINE, fichier)}`);
