// scripts/documents/banc-recherche.mjs — banc de recherche de l'outil Documents (RAG).
// ============================================================================
// Pour chaque question du jeu, lance la MÊME recherche que l'edge documents-rechercher (rag_rechercher, mêmes
// réglages) et regarde si le document attendu, à la page attendue (± 1), sort dans les N premiers passages.
//
//   node scripts/documents/banc-recherche.mjs --dry-run            # liste le jeu, aucun appel
//   node scripts/documents/banc-recherche.mjs                      # recherche hybride (vecteurs + mots)
//   node scripts/documents/banc-recherche.mjs --mots-seuls         # mots seuls : aucun appel au service de vecteurs
//   node scripts/documents/banc-recherche.mjs --sans-filtre        # sans borner à l'appareil de la question
//   node scripts/documents/banc-recherche.mjs --genre regles       # « Règles et guides » ou « notices », sans appareil
//
// Options : --nombre <1..20> (défaut 8), --modele <clé> (défaut : modèle actif), --ids a,b, --user <uuid>,
//           --env <fichier> (défaut .env.local), --ref <project_ref>, --org <org CORE> (défaut Mayer), --out <dossier>.
//
// Appels (lecture seule, rien n'est écrit en base) :
//   - vecteur de la question : edge documents-ingestion, action `vectoriser_question` (garde MDH_IMPORT_SECRET de
//     .env.local, jamais affichée). L'edge ne calcule que le modèle ACTIF : un autre --modele est refusé tant que ses
//     vecteurs n'ont pas été calculés à côté (procédure de bascule, plan de mise en service) ;
//   - recherche : rag_rechercher par l'API de management, au nom d'un administrateur de l'entreprise
//     (set_config('request.jwt.claims', …) dans la même instruction) : le banc voit ce que cette personne verrait.
// À lancer APRÈS la mise en service (migrations appliquées, edges déployées, documents du jeu préparés).
// Les attendus `valide_par_eric: false` sont signalés dans le rapport : un taux sur des attendus non relus n'engage rien.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requeteDeLaQuestion } from '../../src/lib/documents/motsCles.js';
import { fusionnerAvecPart, metiersDuTexte } from '../../src/lib/documents/natureDocument.js';
import { MODELE_VECTEURS_ACTIF, RECHERCHE } from '../../src/lib/documents/reglages.js';
import { noterQuestion, questionsDuBanc, resumer, sqlAppareil, sqlLibellesAppareils, sqlRecherche } from './banc-recherche-regles.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const drapeau = (nom) => argv.includes(nom);
const arreter = (message) => { console.error(`Erreur : ${message}`); process.exit(1); };

const DRY = drapeau('--dry-run');
const MOTS_SEULS = drapeau('--mots-seuls');
const GENRE = option('--genre');
// Un genre ne va qu'avec une question générale (validerGenre) : il suppose --sans-filtre.
const SANS_FILTRE = drapeau('--sans-filtre') || GENRE !== null;
// --sans-nature : recherche d'avant 20261213_1 (ni métier de la question, ni bibliothèque de l'appareil), pour comparer.
const SANS_NATURE = drapeau('--sans-nature');
const NOMBRE = Number(option('--nombre', String(RECHERCHE.nombre)));
const MODELE = option('--modele', MODELE_VECTEURS_ACTIF.cle);
const IDS = option('--ids') ? option('--ids').split(',').map((s) => s.trim()).filter(Boolean) : null;
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ORG = option('--org', '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'); // org CORE de Mayer
const SORTIE = path.resolve(RACINE, option('--out', 'scripts/ia/out'));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

if (!Number.isInteger(NOMBRE) || NOMBRE < 1 || NOMBRE > 20) arreter('--nombre doit être un entier de 1 à 20');
if (!UUID.test(ORG)) arreter('--org doit être un identifiant d\'organisation');

const lireJson = (relatif) => JSON.parse(fs.readFileSync(path.resolve(RACINE, relatif), 'utf8'));
const propres = lireJson('scripts/documents/data/banc-recherche.json');
let questions = questionsDuBanc(lireJson(propres.reprend), propres);
if (IDS) {
  const inconnus = IDS.filter((id) => !questions.some((q) => q.id === id));
  if (inconnus.length) arreter(`question(s) inconnue(s) : ${inconnus.join(', ')}`);
  questions = questions.filter((q) => IDS.includes(q.id));
}

const attendu = (q) => (q.absent ? 'réponse absente du document (non notée)'
  : [q.documentContient ? `document « ${q.documentContient} »` : null, q.page != null ? `page ${q.page} (± 1)` : null]
    .filter(Boolean).join(', ') || 'rien d\'attendu (non notée)');

if (DRY) {
  console.log(`Banc de recherche : ${questions.length} question(s), ${NOMBRE} passages par question, modèle ${MODELE}${MOTS_SEULS ? ' (mots seuls)' : ''}.`);
  for (const q of questions) {
    const borne = SANS_FILTRE ? 'toute la couche commune'
      : q.appareil ? `appareil « ${q.appareil.marque} ${q.appareil.modele} » d'un client de l'organisation`
        : q.equipmentModelId ? `appareil ${q.equipmentModelId.slice(0, 8)}` : 'toute la couche commune';
    console.log(`- ${q.id}${q.valide ? '' : ' [attendu non validé]'} : « ${q.question} » → ${attendu(q)} ; ${borne} ; mots : ${requeteDeLaQuestion(q.question).requete || '(aucun)'}`);
  }
  console.log('Aucun appel fait (--dry-run).');
  process.exit(0);
}

// ---------------------------------------------------------------------------------------------- accès (lecture seule)
function lireEnv(fichier) {
  const env = {};
  if (!fs.existsSync(fichier)) return env;
  for (const ligne of fs.readFileSync(fichier, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(ligne);
    if (m && !ligne.trimStart().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}
const env = lireEnv(ENV_FICHIER);
const TOKEN_MGMT = process.env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN || '';
const SECRET = process.env.MDH_IMPORT_SECRET || env.MDH_IMPORT_SECRET || '';
if (!TOKEN_MGMT) arreter(`SUPABASE_ACCESS_TOKEN absent (${path.basename(ENV_FICHIER)}) : lecture de la base impossible`);
if (!MOTS_SEULS && !SECRET) arreter(`MDH_IMPORT_SECRET absent (${path.basename(ENV_FICHIER)}) : nécessaire pour le vecteur de la question (ou --mots-seuls)`);

async function sql(requete) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN_MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: requete }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`API de management ${r.status} : ${corps.slice(0, 300)}`);
  return JSON.parse(corps);
}

async function vecteurDe(question) {
  const r = await fetch(`https://${REF}.supabase.co/functions/v1/documents-ingestion`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'vectoriser_question', question }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`vectoriser_question ${r.status} : ${corps.slice(0, 200)}`);
  const d = JSON.parse(corps);
  if (d.modele !== MODELE) {
    throw new Error(`l'edge calcule ${d.modele}, pas ${MODELE} : les vecteurs d'un autre modèle doivent d'abord être calculés à côté`);
  }
  if (!Array.isArray(d.vecteur) || !d.vecteur.length) throw new Error('vectoriser_question : vecteur absent');
  return d.vecteur;
}

let userId = option('--user');
if (userId && !UUID.test(userId)) arreter('--user doit être un identifiant d\'utilisateur');
if (!userId) {
  const lignes = await sql(`SELECT om.user_id FROM core.organization_members om
    WHERE om.org_id = '${ORG.toLowerCase()}'::uuid AND om.role = 'org_admin' AND om.status = 'active' ORDER BY om.created_at LIMIT 1`);
  userId = lignes[0]?.user_id;
  if (!userId) arreter('aucun administrateur actif trouvé pour cette organisation (--user)');
}

// ---------------------------------------------------------------------------------------------------------- le banc
const lignes = [];
for (const q of questions) {
  const debut = performance.now();
  const ligne = { ...q, note: { controle: 'aucun', trouve: null, rang: null, provenance: null }, passages: [], erreur: null, dureeMs: 0 };
  try {
    const vecteur = MOTS_SEULS ? null : await vecteurDe(q.question);
    // appareil du jeu : un client réel de l'organisation, résolu ici en lecture seule, jamais écrit ni affiché
    let clientId = null;
    if (q.appareil && !SANS_FILTRE) {
      clientId = (await sql(sqlAppareil({ orgId: ORG, ...q.appareil })))[0]?.id ?? null;
      if (!clientId) throw new Error(`aucun client de l'organisation n'a l'appareil « ${q.appareil.marque} ${q.appareil.modele} »`);
    }
    // Même recherche que l'edge (_shared/documents/recherche.ts) : métiers de la question favorisés ; question sur un
    // client ou un modèle = ses documents + la bibliothèque des métiers de l'appareil, fusionnés avec part garantie.
    const equipmentModelId = SANS_FILTRE ? null : q.equipmentModelId;
    const parametres = {
      userId, orgId: ORG, modele: MODELE, vecteur, requeteMots: requeteDeLaQuestion(q.question, { appareilConnu: Boolean(clientId || equipmentModelId) }).requete, nombre: NOMBRE,
      equipmentModelId, clientId, poidsCommune: 1, seuil: RECHERCHE.seuil, metiersFavoris: SANS_NATURE ? [] : metiersDuTexte(q.question),
      genre: GENRE,
    };
    ligne.passages = await sql(sqlRecherche(parametres));
    if (!SANS_NATURE && (clientId || equipmentModelId)) {
      const libelles = (await sql(sqlLibellesAppareils({ userId, orgId: ORG, clientId, equipmentModelId })))[0]?.libelles ?? [];
      const metiersAppareil = [...new Set(libelles.flatMap((l) => metiersDuTexte(l)))].sort();
      if (metiersAppareil.length) {
        const biblio = await sql(sqlRecherche({ ...parametres, clientId: null, equipmentModelId: null, metiers: metiersAppareil }));
        ligne.passages = fusionnerAvecPart(ligne.passages, biblio, { nombre: NOMBRE });
      }
    }
    ligne.note = noterQuestion(q, ligne.passages);
  } catch (e) {
    ligne.erreur = e instanceof Error ? e.message : String(e);
  }
  ligne.dureeMs = Math.round(performance.now() - debut);
  lignes.push(ligne);
  const verdict = ligne.erreur ? `ERREUR ${ligne.erreur}`
    : ligne.note.controle === 'aucun' ? 'non notée'
      : ligne.note.trouve ? `trouvée au rang ${ligne.note.rang} (${ligne.note.provenance ?? '?'})` : 'PAS trouvée';
  console.log(`${q.id} : ${verdict} — ${ligne.passages.length} passage(s), ${ligne.dureeMs} ms`);
}

// -------------------------------------------------------------------------------------------------------- le rapport
const sansErreur = lignes.filter((l) => !l.erreur);
const bilan = resumer(sansErreur);
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)} %`);
const durees = sansErreur.map((l) => l.dureeMs).sort((a, b) => a - b);
const centile = (p) => (durees.length ? durees[Math.min(durees.length - 1, Math.floor(p * durees.length))] : null);
const maintenant = new Date();
const horodatage = `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, '0')}-${String(maintenant.getDate()).padStart(2, '0')}`
  + `-${String(maintenant.getHours()).padStart(2, '0')}${String(maintenant.getMinutes()).padStart(2, '0')}`;
const cellule = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

const rapport = [
  `# Banc de recherche — ${horodatage}`,
  '',
  `Modèle de vecteurs : ${MOTS_SEULS ? 'aucun (mots seuls)' : MODELE} · ${NOMBRE} passages par question · ${GENRE ? `genre « ${GENRE} », sans filtre d'appareil` : SANS_FILTRE ? 'sans filtre d\'appareil' : 'borné à l\'appareil de la question quand elle en a un'} · seuil ${RECHERCHE.seuil}.`,
  '',
  `- Questions : ${lignes.length}, dont ${lignes.length - sansErreur.length} en erreur.`,
  `- Notées : ${bilan.controlees} ; trouvées : ${bilan.trouvees} (${pct(bilan.taux)}) ; rang réciproque moyen : ${bilan.mrr == null ? '—' : bilan.mrr.toFixed(2)}.`,
  `- Durée d'une question (vecteur + recherche) : médiane ${centile(0.5) ?? '—'} ms, 95ᵉ centile ${centile(0.95) ?? '—'} ms.`,
  `- **Attendus non validés par Eric : ${bilan.nonValidees} sur ${sansErreur.length}** — tant qu'ils ne sont pas relus, ces chiffres ne valent que comme repère.`,
  '',
  '| Question | Attendu | Résultat | Rang | Par | Premier passage rendu | ms |',
  '|---|---|---|---|---|---|---|',
  ...lignes.map((l) => {
    const premier = l.passages[0];
    const resultat = l.erreur ? `erreur : ${l.erreur}` : l.note.controle === 'aucun' ? 'non notée' : l.note.trouve ? 'trouvée' : '**pas trouvée**';
    return `| ${cellule(l.id)}${l.valide ? '' : ' ⚠'} — ${cellule(l.question)} | ${cellule(attendu(l))} | ${cellule(resultat)} | ${l.note.rang ?? '—'} | ${cellule(l.note.provenance ?? '—')} | ${premier ? cellule(`${premier.titre} p. ${premier.page_debut}${premier.page_fin !== premier.page_debut ? `-${premier.page_fin}` : ''} (${premier.provenance})`) : 'aucun passage'} | ${l.dureeMs} |`;
  }),
  '',
  '⚠ = attendu non validé par Eric.',
  '',
].join('\n');

fs.mkdirSync(SORTIE, { recursive: true });
const fichier = path.join(SORTIE, `banc-recherche-${horodatage}${MOTS_SEULS ? '-mots' : ''}${SANS_FILTRE ? '-sans-filtre' : ''}.md`);
fs.writeFileSync(fichier, rapport, 'utf8');
console.log(`\nNotées ${bilan.controlees}, trouvées ${bilan.trouvees} (${pct(bilan.taux)}), rang réciproque moyen ${bilan.mrr == null ? '—' : bilan.mrr.toFixed(2)}.`);
console.log(`Rapport : ${path.relative(RACINE, fichier)}`);
if (lignes.length !== sansErreur.length) process.exit(1);
