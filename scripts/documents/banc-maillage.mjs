// scripts/documents/banc-maillage.mjs — banc du MAILLAGE de « Demander à la documentation ».
// ============================================================================
// Pour chaque question du jeu (scripts/documents/data/banc-maillage.json), rejoue ce que fait l'edge
// documents-repondre pour une question sur un client : recherche (rag_rechercher), accroches des appareils
// (rag_accroches_appareils → accrochesDeLaQuestion), passages maillés (rag_passages_mailles → fusionnerMaillage), puis
// l'élargissement aux documents courts (rag_passages_des_documents → elargirPassages) — avec les MÊMES modules purs.
// Rapport :
//   - rappel documentaire (documents attendus présents ÷ attendus), sans et avec maillage ;
//   - par question, le nombre de passages ajoutés par le maillage et la longueur ajoutée à la consigne (caractères,
//     jetons estimés large à 3 caractères par jeton, coût d'entrée au modèle de question_documents).
//
//   node scripts/documents/banc-maillage.mjs --dry-run            # liste le jeu, aucun appel
//   node scripts/documents/banc-maillage.mjs                      # recherche hybride (vecteurs + mots)
//   node scripts/documents/banc-maillage.mjs --mots-seuls         # aucun appel au service de vecteurs
//
// Options : --ids a,b, --user <uuid>, --env <fichier> (défaut .env.local), --ref <project_ref>, --org <org CORE>
//           (défaut Mayer), --out <dossier> (défaut scripts/documents/out, ignoré par git).
//
// Appels (rien n'est écrit en base, aucun modèle payant) :
//   - vecteur de la question : edge documents-ingestion, action `vectoriser_question` (MDH_IMPORT_SECRET) ;
//   - base : API de management (SUPABASE_ACCESS_TOKEN), chaque envoi dans une transaction en LECTURE SEULE ; la
//     recherche, les accroches, les passages maillés et les documents courts sous l'identité d'un administrateur de
//     l'organisation et le rôle `authenticated` (ce que verrait cette personne) ; la résolution de l'appareil (marque +
//     modèle → un client) en lecture de service, jamais écrite ni affichée.
// À lancer APRÈS la mise en service de la tranche 3 (20261210_1 et _2 appliquées, référence chargée, documents
// enrichis), sur le oui d'Eric. Les attendus `valide_par_eric: false` sont signalés dans le rapport.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAILLAGE, accrochesDeLaQuestion, fusionnerMaillage } from '../../src/lib/documents/accrochesQuestion.js';
import { extraireTermes, requeteMots, termesAvecSynonymes } from '../../src/lib/documents/motsCles.js';
import { poidsCoucheCommune } from '../../src/lib/documents/poidsCouche.js';
import { MODELE_VECTEURS_ACTIF, RECHERCHE } from '../../src/lib/documents/reglages.js';
import { ELARGISSEMENT, PASSAGES_MAX, documentsAElargir, elargirPassages } from '../../src/lib/documents/reponseQuestion.js';
import { USAGES } from '../../src/lib/ia/credits.js';
import { sqlAppareil, sqlRecherche } from './banc-recherche-regles.mjs';
import {
  COUCHES_EDGE, coutDuMaillage, enLectureSeule, lireJeuMaillage, rappelDocumentaire, resumerMaillage, sqlAccroches,
  sqlPassagesDesDocuments, sqlPassagesMailles, trouvesCommeLEdge,
} from './banc-maillage-regles.mjs';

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
const IDS = option('--ids') ? option('--ids').split(',').map((s) => s.trim()).filter(Boolean) : null;
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ORG = option('--org', '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'); // org CORE de Mayer
const SORTIE = path.resolve(RACINE, option('--out', 'scripts/documents/out'));
const MODELE_QUESTION = USAGES.question_documents.modele;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!UUID.test(ORG)) arreter('--org doit être un identifiant d\'organisation');

let questions = lireJeuMaillage(JSON.parse(fs.readFileSync(path.resolve(RACINE, 'scripts/documents/data/banc-maillage.json'), 'utf8')));
if (IDS) {
  const inconnus = IDS.filter((id) => !questions.some((q) => q.id === id));
  if (inconnus.length) arreter(`question(s) inconnue(s) : ${inconnus.join(', ')}`);
  questions = questions.filter((q) => IDS.includes(q.id));
}

if (DRY) {
  const nonValides = questions.filter((q) => !q.valide).length;
  console.log(`Banc du maillage : ${questions.length} question(s), ${PASSAGES_MAX} passages trouvés au plus, maillage ${MAILLAGE.parAlarme} par alarme et ${MAILLAGE.total} au total${MOTS_SEULS ? ' (mots seuls)' : ''}.`);
  console.log(`Attendus non validés par Eric : ${nonValides} sur ${questions.length}.`);
  for (const q of questions) {
    const attendus = q.documentsAttendus.length ? q.documentsAttendus.map((a) => `« ${a} »`).join(', ') : 'aucun (coût seul)';
    console.log(`- ${q.id}${q.valide ? '' : ' [attendu non validé]'} : « ${q.question} » ; appareil « ${q.appareil.marque} ${q.appareil.modele} » ; attendus : ${attendus}`);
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

/** Une lecture, dans une transaction en lecture seule (enLectureSeule), au nom de `userId` s'il est donné. */
async function lire(requete, userId = null) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN_MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: enLectureSeule(requete, userId ? { userId } : {}) }),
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
  if (d.modele !== MODELE_VECTEURS_ACTIF.cle) throw new Error(`l'edge calcule ${d.modele}, pas ${MODELE_VECTEURS_ACTIF.cle}`);
  if (!Array.isArray(d.vecteur) || !d.vecteur.length) throw new Error('vectoriser_question : vecteur absent');
  return d.vecteur;
}

let userId = option('--user');
if (userId && !UUID.test(userId)) arreter('--user doit être un identifiant d\'utilisateur');
if (!userId) {
  const lignes = await lire(`SELECT om.user_id FROM core.organization_members om
    WHERE om.org_id = '${ORG.toLowerCase()}'::uuid AND om.role = 'org_admin' AND om.status = 'active' ORDER BY om.created_at LIMIT 1`);
  userId = lignes[0]?.user_id;
  if (!userId) arreter('aucun administrateur actif trouvé pour cette organisation (--user)');
}

/** Élargissement aux documents courts, comme l'edge ; une lecture en échec laisse les passages tels quels. */
async function elargir(liste) {
  const ids = documentsAElargir(liste);
  if (!ids.length) return liste;
  const complets = await lire(sqlPassagesDesDocuments({ documentIds: ids, passagesMax: ELARGISSEMENT.passagesDocumentMax }), userId);
  const parDocument = new Map();
  for (const c of complets) {
    if (!parDocument.has(c.document_id)) parDocument.set(c.document_id, []);
    parDocument.get(c.document_id).push(c);
  }
  return elargirPassages(liste, parDocument).lignes;
}

// ---------------------------------------------------------------------------------------------------------- le banc
const resultats = [];
for (const q of questions) {
  const debut = performance.now();
  const ligne = { ...q, accroches: null, rappelSans: null, rappelAvec: null, cout: null, trouves: 0, mailles: 0, erreur: null, dureeMs: 0 };
  try {
    const clientId = (await lire(sqlAppareil({ orgId: ORG, ...q.appareil })))[0]?.id ?? null;
    if (!clientId) throw new Error(`aucun client de l'organisation n'a l'appareil « ${q.appareil.marque} ${q.appareil.modele} »`);
    const vecteur = MOTS_SEULS ? null : await vecteurDe(q.question);
    const lignes = await lire(sqlRecherche({
      userId, orgId: ORG, modele: MODELE_VECTEURS_ACTIF.cle, vecteur,
      requeteMots: requeteMots(termesAvecSynonymes(q.question, extraireTermes(q.question))), nombre: PASSAGES_MAX,
      equipmentModelId: null, clientId, couches: [...COUCHES_EDGE], contenuEntier: true, seuil: RECHERCHE.seuil,
      poidsCommune: poidsCoucheCommune({ clientId, termesNormatifs: [], question: q.question, poidsRegle: RECHERCHE.poids_commune }),
    }), userId);
    const trouves = trouvesCommeLEdge(lignes);
    ligne.trouves = trouves.length;

    const accroches = (await lire(sqlAccroches({ orgId: ORG, clientId }), userId))[0]?.accroches ?? null;
    const nommees = accrochesDeLaQuestion(q.question, accroches);
    ligne.accroches = nommees;
    let avecMaillage = trouves;
    if (nommees.alarmes.length || nommees.concepts.length) {
      const mailles = await lire(sqlPassagesMailles({
        orgId: ORG, alarmes: nommees.alarmes, concepts: nommees.concepts,
        documentIds: [...new Set(trouves.map((l) => l.document_id))], vecteur, modele: MODELE_VECTEURS_ACTIF.cle,
        parAlarme: MAILLAGE.parAlarme, total: MAILLAGE.total,
      }), userId);
      ligne.mailles = mailles.length;
      avecMaillage = fusionnerMaillage(trouves, mailles, { total: MAILLAGE.total });
    }

    ligne.rappelSans = rappelDocumentaire(q.documentsAttendus, trouves);
    ligne.rappelAvec = rappelDocumentaire(q.documentsAttendus, avecMaillage);
    // Coût : consigne après élargissement, comme l'edge, avec et sans maillage ; les passages ajoutés se comptent
    // avant l'élargissement (provenance « maillage »).
    const sansElargi = await elargir(trouves);
    const avecElargi = avecMaillage === trouves ? sansElargi : await elargir(avecMaillage);
    const cout = coutDuMaillage({ question: q.question, sans: sansElargi, avec: avecElargi, modele: MODELE_QUESTION });
    ligne.cout = { ...cout, passagesAjoutes: avecMaillage.filter((l) => l.provenance === 'maillage').length };
  } catch (e) {
    ligne.erreur = e instanceof Error ? e.message : String(e);
  }
  ligne.dureeMs = Math.round(performance.now() - debut);
  resultats.push(ligne);
  console.log(ligne.erreur ? `${q.id} : ERREUR ${ligne.erreur}`
    : `${q.id} : ${ligne.trouves} trouvé(s), ${ligne.cout.passagesAjoutes} ajouté(s) par le maillage, +${ligne.cout.caracteresAjoutes} caractères — ${ligne.dureeMs} ms`);
}

// -------------------------------------------------------------------------------------------------------- le rapport
const sansErreur = resultats.filter((l) => !l.erreur);
const bilan = resumerMaillage(sansErreur);
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)} %`);
const usd = (x) => (x == null ? '—' : `${x.toFixed(5)} $`);
const maintenant = new Date();
const horodatage = `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, '0')}-${String(maintenant.getDate()).padStart(2, '0')}`
  + `-${String(maintenant.getHours()).padStart(2, '0')}${String(maintenant.getMinutes()).padStart(2, '0')}`;
const cellule = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const accroches = (a) => (a ? [...a.alarmes, ...a.concepts].join(', ') || 'aucune' : '—');

const rapport = [
  `# Banc du maillage — ${horodatage}`,
  '',
  `${MOTS_SEULS ? 'Mots seuls (sans vecteur)' : `Vecteurs ${MODELE_VECTEURS_ACTIF.cle} + mots`} · ${PASSAGES_MAX} passages trouvés au plus · maillage ${MAILLAGE.parAlarme} par alarme, ${MAILLAGE.total} au total · coût au tarif d'entrée de ${MODELE_QUESTION}, jetons estimés large (3 caractères par jeton).`,
  '',
  `- Questions : ${resultats.length}, dont ${resultats.length - sansErreur.length} en erreur ; maillage déclenché sur ${bilan.avecMaillage}.`,
  `- Rappel documentaire (${bilan.notees} question(s) notée(s)) : sans maillage ${pct(bilan.rappelSans)}, avec maillage ${pct(bilan.rappelAvec)}.`,
  `- Ajouté par le maillage, en moyenne par question : ${bilan.passagesAjoutesMoyen == null ? '—' : bilan.passagesAjoutesMoyen.toFixed(1)} passage(s), ${bilan.caracteresAjoutesMoyen ?? '—'} caractères (au plus ${bilan.caracteresAjoutesMax ?? '—'}), ≈ ${bilan.jetonsAjoutesMoyen ?? '—'} jetons, ${usd(bilan.coutUsdAjouteMoyen)}.`,
  `- **Attendus non validés par Eric : ${sansErreur.filter((l) => !l.valide).length} sur ${sansErreur.length}** — un rappel sur des attendus non relus ne vaut que comme repère.`,
  '',
  '| Question | Accroches | Trouvés | Maillés rendus | Ajoutés | Caractères | Jetons ≈ | Coût | Rappel sans | Rappel avec | ms |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  ...resultats.map((l) => (l.erreur
    ? `| ${cellule(l.id)} — ${cellule(l.question)} | erreur : ${cellule(l.erreur)} | | | | | | | | | ${l.dureeMs} |`
    : `| ${cellule(l.id)}${l.valide ? '' : ' ⚠'} — ${cellule(l.question)} | ${cellule(accroches(l.accroches))} | ${l.trouves} | ${l.mailles} | ${l.cout.passagesAjoutes} | +${l.cout.caracteresAjoutes} | +${l.cout.jetonsAjoutes} | ${usd(l.cout.coutUsdAjoute)} | ${pct(l.rappelSans.rappel)} | ${pct(l.rappelAvec.rappel)} | ${l.dureeMs} |`)),
  '',
  '⚠ = attendu non validé par Eric. Rappel « — » = aucun document attendu (coût seul). Les appareils de chaque document',
  '(rag_documents_appareils) ne sont pas lus : même écart avec et sans maillage.',
  '',
].join('\n');

fs.mkdirSync(SORTIE, { recursive: true });
const fichier = path.join(SORTIE, `banc-maillage-${horodatage}${MOTS_SEULS ? '-mots' : ''}.md`);
fs.writeFileSync(fichier, rapport, 'utf8');
console.log(`\nRappel sans maillage ${pct(bilan.rappelSans)}, avec ${pct(bilan.rappelAvec)} ; +${bilan.caracteresAjoutesMoyen ?? '—'} caractères en moyenne.`);
console.log(`Rapport : ${path.relative(RACINE, fichier)}`);
if (resultats.length !== sansErreur.length) process.exitCode = 1;
