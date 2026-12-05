// scripts/documents/echantillon-enrichissement.mjs — échantillon de passages ENRICHIS, pour la relecture à la main.
// ============================================================================
// Tire au hasard N passages enrichis (couche commune, génération active) et écrit pour chacun son texte, ses cibles
// posées et à valider, ses concepts, ses références et ses questions types, dans
// scripts/documents/out/echantillon-enrichissement.md (dossier ignoré par git).
//
//   node scripts/documents/echantillon-enrichissement.mjs --dry-run --taille 50   # dit ce qu'il lirait, aucun appel
//   node scripts/documents/echantillon-enrichissement.mjs --taille 50
//
// Options : --taille <1..200> (défaut 50), --env <fichier> (défaut .env.local), --ref <project_ref>, --out <dossier>.
// LECTURE SEULE, bornée : un compte (une ligne), un tirage de N identifiants (tirage BERNOULLI d'abord au-delà de
// 5 000 passages enrichis), puis les détails de ces N passages ; chaque envoi dans une transaction en lecture seule.
// Jamais une table entière d'un coup. À lancer APRÈS la mise en service de l'enrichissement, sur le oui d'Eric.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { enLectureSeule } from './banc-maillage-regles.mjs';
import { lireTaille, rendreEchantillon, sqlCompte, sqlDetails, sqlTirage } from './echantillon-enrichissement-regles.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const arreter = (message) => { console.error(`Erreur : ${message}`); process.exit(1); };

let TAILLE;
try { TAILLE = lireTaille(option('--taille')); } catch (e) { arreter(e.message); }
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const SORTIE = path.resolve(RACINE, option('--out', 'scripts/documents/out'));

if (argv.includes('--dry-run')) {
  console.log(`Échantillon d'enrichissement : ${TAILLE} passages enrichis tirés au hasard (couche commune, génération active).`);
  console.log('Lectures prévues : un compte, un tirage borné, les détails des passages tirés (lecture seule).');
  console.log(`Sortie : ${path.relative(RACINE, path.join(SORTIE, 'echantillon-enrichissement.md'))}`);
  console.log('Aucun appel fait (--dry-run).');
  process.exit(0);
}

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

async function lire(requete) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: enLectureSeule(requete) }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`API de management ${r.status} : ${corps.slice(0, 300)}`);
  return JSON.parse(corps);
}

try {
  const total = Number((await lire(sqlCompte()))[0]?.n ?? 0);
  if (!total) {
    console.log('Aucun passage enrichi : rien à tirer (l\'enrichissement a-t-il tourné ?).');
  } else {
    const ids = (await lire(sqlTirage({ taille: TAILLE, total }))).map((l) => l.passage_id);
    const details = sqlDetails(ids);
    const lignes = details ? await lire(details) : [];
    const maintenant = new Date();
    const horodatage = `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, '0')}-${String(maintenant.getDate()).padStart(2, '0')}`
      + `-${String(maintenant.getHours()).padStart(2, '0')}${String(maintenant.getMinutes()).padStart(2, '0')}`;
    fs.mkdirSync(SORTIE, { recursive: true });
    const fichier = path.join(SORTIE, 'echantillon-enrichissement.md');
    fs.writeFileSync(fichier, rendreEchantillon({ horodatage, taille: TAILLE, total, lignes }), 'utf8');
    console.log(`${lignes.length} passage(s) sur ${total} enrichis. Échantillon : ${path.relative(RACINE, fichier)}`);
  }
} catch (e) {
  console.error(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
