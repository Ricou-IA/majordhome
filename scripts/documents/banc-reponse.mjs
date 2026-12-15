// scripts/documents/banc-reponse.mjs — banc de RÉPONSES de la question à la documentation.
// ============================================================================
// Pour chaque question du jeu (le même que le banc de recherche), rejoue ce que fait l'edge documents-repondre pour
// une question posée depuis la Bibliothèque (pas de client, donc pas de fiche) : recherche, appareils des documents,
// consigne (construireConsigneQuestion), modèle, vérification (verifierReponseQuestion) — avec les MÊMES modules
// purs. Puis note la réponse : la page attendue est-elle CITÉE (± 1), le bon document est-il cité, le refus est-il
// juste quand la réponse n'est pas dans la documentation, combien de réponses sans source.
//
//   node scripts/documents/banc-reponse.mjs --dry-run            # liste le jeu, aucun appel
//   node scripts/documents/banc-reponse.mjs --relais             # PAYANT : appelle le modèle par l'edge ia-banc-relais
//   node scripts/documents/banc-reponse.mjs --relais --sans-filtre   # sans borner à l'appareil de la question
//
// Options : --model <claude-haiku-5-5|claude-sonnet-5-5> (défaut : celui de l'usage question_documents), --ids a,b,
//           --user <uuid>, --env <fichier> (défaut .env.local), --ref <project_ref>, --org <org CORE> (défaut Mayer),
//           --out <dossier> (défaut scripts/ia/out, ignoré par git).
//
// Appels (rien n'est écrit en base, rien n'est débité à l'entreprise) :
//   - vecteur de la question : edge documents-ingestion, action `vectoriser_question` (garde MDH_IMPORT_SECRET) ;
//   - recherche et appareils : rag_rechercher et rag_documents_appareils par l'API de management, la recherche au nom
//     d'un administrateur de l'entreprise (le banc voit ce que cette personne verrait) ;
//   - modèle : edge temporaire ia-banc-relais (--relais, clé du serveur, garde MDH_IMPORT_SECRET), ou l'API en direct
//     si ANTHROPIC_API_KEY est dans l'environnement ou dans .env.local. Aucune clé n'est affichée.
// À lancer APRÈS la mise en service (migration 20261205_1 appliquée, documents du jeu préparés), sur le oui d'Eric :
// c'est un appel payant par question. Les attendus `valide_par_eric: false` sont signalés dans le rapport.
// Écarts connus avec l'edge : le banc ne lit aucune fiche de client (les questions du jeu portent sur des appareils),
// n'ajoute ni les passages maillés, ni les documents courts lus en entier, ni l'état des appareils.
// Réponses entières et passages fournis : fichier .json à côté du rapport.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requeteDeLaQuestion } from '../../src/lib/documents/motsCles.js';
import { fusionnerAvecPart, metiersDuTexte } from '../../src/lib/documents/natureDocument.js';
import { MODELE_VECTEURS_ACTIF, RECHERCHE } from '../../src/lib/documents/reglages.js';
import {
  MAX_TOKENS_QUESTION, OUTIL_REPONSE_QUESTION, PASSAGES_MAX, construireConsigneQuestion, decisionAppel,
  sourcesDeLaReponse, verifierReponseQuestion,
} from '../../src/lib/documents/reponseQuestion.js';
import { USAGES, coutUsd } from '../../src/lib/ia/credits.js';
import { questionsDuBanc, sqlLibellesAppareils, sqlRecherche } from './banc-recherche-regles.mjs';
import { noterReponse, passagesDepuisLignes, resumerReponses, sqlAppareils, sqlNomDuModele } from './banc-reponse-regles.mjs';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const drapeau = (nom) => argv.includes(nom);
const arreter = (message) => { console.error(`Erreur : ${message}`); process.exit(1); };

const DRY = drapeau('--dry-run');
const SANS_FILTRE = drapeau('--sans-filtre');
const RELAIS = drapeau('--relais');
const MODELE = option('--model', USAGES.question_documents.modele);
const IDS = option('--ids') ? option('--ids').split(',').map((s) => s.trim()).filter(Boolean) : null;
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ORG = option('--org', '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'); // org CORE de Mayer
const SORTIE = path.resolve(RACINE, option('--out', 'scripts/ia/out'));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODELES_PERMIS = ['claude-haiku-5-5', 'claude-sonnet-5-5']; // ceux que relaie ia-banc-relais
const DELAI_MS = 120_000;

if (!UUID.test(ORG)) arreter('--org doit être un identifiant d\'organisation');
if (!MODELES_PERMIS.includes(MODELE)) arreter(`--model doit être l'un de : ${MODELES_PERMIS.join(', ')}`);

const lireJson = (relatif) => JSON.parse(fs.readFileSync(path.resolve(RACINE, relatif), 'utf8'));
const propres = lireJson('scripts/documents/data/banc-recherche.json');
let questions = questionsDuBanc(lireJson(propres.reprend), propres);
if (IDS) {
  const inconnus = IDS.filter((id) => !questions.some((q) => q.id === id));
  if (inconnus.length) arreter(`question(s) inconnue(s) : ${inconnus.join(', ')}`);
  questions = questions.filter((q) => IDS.includes(q.id));
}

const attendu = (q) => (q.absent ? 'pas de réponse dans la documentation : un refus est attendu'
  : [q.documentContient ? `document « ${q.documentContient} » cité` : null, q.page != null ? `page ${q.page} citée (± 1)` : null]
    .filter(Boolean).join(', ') || 'rien d\'attendu (non notée)');

if (DRY) {
  console.log(`Banc de réponses : ${questions.length} question(s), ${PASSAGES_MAX} passages au plus par question, modèle ${MODELE}.`);
  for (const q of questions) {
    const borne = SANS_FILTRE || !q.equipmentModelId ? 'toute la couche commune' : `appareil ${q.equipmentModelId.slice(0, 8)}`;
    console.log(`- ${q.id}${q.valide ? '' : ' [attendu non validé]'} : « ${q.question} » → ${attendu(q)} ; ${borne}`);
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
const fichierEnv = path.basename(ENV_FICHIER);
const TOKEN_MGMT = process.env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN || '';
const SECRET = process.env.MDH_IMPORT_SECRET || env.MDH_IMPORT_SECRET || '';
const CLE_ANTHROPIC = process.env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY || '';
if (!TOKEN_MGMT) arreter(`SUPABASE_ACCESS_TOKEN absent (${fichierEnv}) : lecture de la base impossible`);
if (!SECRET) arreter(`MDH_IMPORT_SECRET absent (${fichierEnv}) : nécessaire pour le vecteur de la question${RELAIS ? ' et pour --relais' : ''}`);
if (!RELAIS && !CLE_ANTHROPIC) {
  arreter(`aucun accès au modèle : ajouter --relais (edge ia-banc-relais déployée, sur le oui d'Eric) ou fournir ANTHROPIC_API_KEY (environnement ou ${fichierEnv}). Le jeu se vérifie sans appel avec --dry-run.`);
}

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
  if (d.modele !== MODELE_VECTEURS_ACTIF.cle) throw new Error(`l'edge calcule ${d.modele}, pas le modèle de vecteurs actif`);
  if (!Array.isArray(d.vecteur) || !d.vecteur.length) throw new Error('vectoriser_question : vecteur absent');
  return d.vecteur;
}

/** Appel du modèle (pas de SDK dans package.json : `fetch`, comme le banc de la notice). */
async function appeler({ system, blocs }) {
  const debut = performance.now();
  const lancer = async (choix) => {
    const ctrl = new AbortController();
    const minuterie = setTimeout(() => ctrl.abort(), DELAI_MS);
    try {
      return await fetch(RELAIS ? `https://${REF}.supabase.co/functions/v1/ia-banc-relais` : 'https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: RELAIS
          ? { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' }
          : { 'x-api-key': CLE_ANTHROPIC, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: MODELE, max_tokens: MAX_TOKENS_QUESTION, system,
          messages: [{ role: 'user', content: blocs }],
          tools: [OUTIL_REPONSE_QUESTION],
          tool_choice: choix === 'force' ? { type: 'tool', name: OUTIL_REPONSE_QUESTION.name } : { type: 'auto' },
        }),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(minuterie);
    }
  };
  let r;
  try {
    r = await lancer('force');
    if (r.status === 400) {
      const t = await r.clone().text();
      if (/tool_choice/i.test(t)) r = await lancer('auto'); // même repli que l'edge (appelerClaude)
    }
  } catch (e) {
    return { ok: false, erreur: e?.name === 'AbortError' ? `délai de ${DELAI_MS} ms dépassé` : 'réseau', dureeMs: performance.now() - debut };
  }
  const dureeMs = performance.now() - debut;
  const texte = await r.text();
  if (!r.ok) return { ok: false, erreur: `HTTP ${r.status} : ${texte.slice(0, 200).replace(/\s+/g, ' ')}`, dureeMs };
  let corps;
  try { corps = JSON.parse(texte); } catch { return { ok: false, erreur: 'réponse non JSON', dureeMs }; }
  if (corps.stop_reason === 'refusal') return { ok: false, erreur: 'refus du modèle (refusal)', dureeMs, usage: corps.usage ?? null };
  const contenu = Array.isArray(corps.content) ? corps.content : [];
  const outil = contenu.find((b) => b?.type === 'tool_use' && b?.name === OUTIL_REPONSE_QUESTION.name);
  const brut = contenu.filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).join('\n');
  return { ok: true, entree: outil ? outil.input : brut, usage: corps.usage ?? null, dureeMs };
}

let userId = option('--user');
if (userId && !UUID.test(userId)) arreter('--user doit être un identifiant d\'utilisateur');
if (!userId) {
  const admins = await sql(`SELECT om.user_id FROM core.organization_members om
    WHERE om.org_id = '${ORG.toLowerCase()}'::uuid AND om.role = 'org_admin' AND om.status = 'active' ORDER BY om.created_at LIMIT 1`);
  userId = admins[0]?.user_id;
  if (!userId) arreter('aucun administrateur actif trouvé pour cette organisation (--user)');
}

// ---------------------------------------------------------------------------------------------------------- le banc
const nomsDeModeles = new Map();
async function nomDuModele(equipmentModelId) {
  if (!nomsDeModeles.has(equipmentModelId)) {
    const [m] = await sql(sqlNomDuModele({ orgId: ORG, equipmentModelId }));
    const propre = (v) => (typeof v === 'string' ? v.trim() : '');
    nomsDeModeles.set(equipmentModelId, m ? [propre(m.brand), propre(m.model_name) || propre(m.name)].filter(Boolean).join(' ') : '');
  }
  return nomsDeModeles.get(equipmentModelId);
}

const lignes = [];
for (const q of questions) {
  const debut = performance.now();
  const ligne = { ...q, note: null, passages: [], verif: null, sources: [], coutUsd: null, appelFait: false, erreur: null, dureeMs: 0 };
  try {
    const modeleBorne = SANS_FILTRE ? null : q.equipmentModelId;
    const parametres = {
      userId, orgId: ORG, modele: MODELE_VECTEURS_ACTIF.cle, vecteur: await vecteurDe(q.question),
      requeteMots: requeteDeLaQuestion(q.question, { appareilConnu: Boolean(modeleBorne) }).requete, nombre: PASSAGES_MAX, equipmentModelId: modeleBorne,
      poidsCommune: 1, seuil: RECHERCHE.seuil, contenuEntier: true, metiersFavoris: metiersDuTexte(q.question),
    };
    let trouvees = await sql(sqlRecherche(parametres));
    // Question sur un appareil : la bibliothèque des métiers de l'appareil s'ajoute, comme dans l'edge (R803).
    if (modeleBorne) {
      const libelles = (await sql(sqlLibellesAppareils({ userId, orgId: ORG, clientId: null, equipmentModelId: modeleBorne })))[0]?.libelles ?? [];
      const metiers = [...new Set(libelles.flatMap((l) => metiersDuTexte(l)))].sort();
      if (metiers.length) {
        const biblio = await sql(sqlRecherche({ ...parametres, equipmentModelId: null, metiers }));
        trouvees = fusionnerAvecPart(trouvees, biblio, { nombre: PASSAGES_MAX });
      }
    }
    const idsDocuments = [...new Set(trouvees.map((l) => l.document_id))];
    const liens = idsDocuments.length ? await sql(sqlAppareils({ orgId: ORG, documentIds: idsDocuments })) : [];
    ligne.passages = passagesDepuisLignes(trouvees, liens, PASSAGES_MAX, modeleBorne ? await nomDuModele(modeleBorne) : null);

    if (decisionAppel({ passages: ligne.passages, clientId: null, contexteVide: true }) === 'appeler') {
      const r = await appeler(construireConsigneQuestion({ question: q.question, passages: ligne.passages, contexte: '' }));
      ligne.appelFait = true;
      ligne.coutUsd = r.usage ? coutUsd(MODELE, r.usage) : null;
      if (!r.ok) throw new Error(r.erreur);
      ligne.verif = verifierReponseQuestion(r.entree, { nbPassages: ligne.passages.length, avecContexte: false });
    } else {
      // Aucun passage : l'edge répond « rien dans la documentation » sans appeler le modèle.
      ligne.verif = { ok: true, reponse: '', rienTrouve: true, citations: [], dApresLaFiche: false, etapes: [], sansSource: false };
    }
    ligne.sources = ligne.verif.ok ? sourcesDeLaReponse(ligne.verif.citations, ligne.passages) : [];
    ligne.note = noterReponse(q, { passages: ligne.passages, verif: ligne.verif });
  } catch (e) {
    ligne.erreur = e instanceof Error ? e.message : String(e);
  }
  ligne.dureeMs = Math.round(performance.now() - debut);
  lignes.push(ligne);
  const n = ligne.note;
  const verdict = ligne.erreur ? `ERREUR ${ligne.erreur}`
    : n.illisible ? 'réponse ILLISIBLE'
      : q.absent ? (n.refusJuste ? 'refus juste' : 'A RÉPONDU alors que rien n\'est attendu')
        : [n.pageCitee == null ? null : n.pageCitee ? 'page citée' : 'page NON citée',
          n.documentCite == null ? null : n.documentCite ? 'document cité' : 'document NON cité',
          n.sansSource ? 'SANS source' : null].filter(Boolean).join(', ') || 'non notée';
  console.log(`${q.id} : ${verdict} — ${ligne.passages.length} passage(s), ${ligne.dureeMs} ms${ligne.coutUsd == null ? '' : `, ${ligne.coutUsd.toFixed(4)} $`}`);
}

// -------------------------------------------------------------------------------------------------------- le rapport
const bilan = resumerReponses(lignes);
const maintenant = new Date();
const horodatage = `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, '0')}-${String(maintenant.getDate()).padStart(2, '0')}`
  + `-${String(maintenant.getHours()).padStart(2, '0')}${String(maintenant.getMinutes()).padStart(2, '0')}`;
const cellule = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const ouiNon = (v) => (v == null ? '—' : v ? 'oui' : '**non**');
const sur = (a, b) => (b ? `${a} sur ${b}` : 'sans objet');

const rapport = [
  `# Banc de réponses — ${horodatage}`,
  '',
  `Modèle : ${MODELE} · ${PASSAGES_MAX} passages au plus · ${SANS_FILTRE ? 'sans filtre d\'appareil' : 'borné à l\'appareil de la question quand elle en a un'} · questions sans client (aucune fiche lue).`,
  '',
  `- Questions : ${bilan.total}, dont ${bilan.erreurs} en erreur et ${bilan.illisibles} réponse(s) illisible(s).`,
  `- Page attendue citée (± 1) : ${sur(bilan.pageCitee, bilan.pagesAttendues)} ; bon document cité : ${sur(bilan.documentCite, bilan.documentsAttendus)}.`,
  `- Refus justes (réponse absente de la documentation) : ${sur(bilan.refusJustes, bilan.refusAttendus)} ; réponses sans source : ${bilan.sansSource}.`,
  `- Coût d'une question : ${bilan.coutMoyenUsd.toFixed(4)} $ en moyenne, ${bilan.coutMaxUsd.toFixed(4)} $ au plus ; durée médiane (vecteur, recherche, modèle) : ${bilan.dureeP50Ms} ms.`,
  `- **Attendus non validés par Eric : ${bilan.nonValidees} sur ${bilan.total}** — tant qu'ils ne sont pas relus, ces chiffres ne valent que comme repère.`,
  '',
  '| Question | Attendu | Page citée | Document cité | Refus juste | Sources citées | Réponse | $ | ms |',
  '|---|---|---|---|---|---|---|---|---|',
  ...lignes.map((l) => {
    const n = l.note;
    const sources = l.sources.map((s) => `${s.titre} ${s.pages}`.trim()).join(' ; ') || (n?.sansSource ? '**aucune**' : '—');
    const reponse = l.erreur ? `erreur : ${l.erreur}` : !l.verif?.ok ? `illisible : ${String(l.verif?.brut ?? '').slice(0, 120)}`
      : l.verif.rienTrouve ? (l.appelFait ? 'rien trouvé' : 'rien trouvé (aucun passage, modèle non appelé)') : l.verif.reponse.slice(0, 240);
    return `| ${cellule(l.id)}${l.valide ? '' : ' ⚠'} — ${cellule(l.question)} | ${cellule(attendu(l))} | ${ouiNon(n?.pageCitee)} | ${ouiNon(n?.documentCite)} | ${ouiNon(n?.refusJuste)} | ${cellule(sources)} | ${cellule(reponse)} | ${l.coutUsd == null ? '—' : l.coutUsd.toFixed(4)} | ${l.dureeMs} |`;
  }),
  '',
  '⚠ = attendu non validé par Eric.',
  '',
].join('\n');

fs.mkdirSync(SORTIE, { recursive: true });
const fichier = path.join(SORTIE, `banc-reponse-${horodatage}-${MODELE}${SANS_FILTRE ? '-sans-filtre' : ''}.md`);
fs.writeFileSync(fichier, rapport, 'utf8');
fs.writeFileSync(fichier.replace(/\.md$/, '.json'), JSON.stringify(lignes.map((l) => ({
  id: l.id, question: l.question, erreur: l.erreur, note: l.note, coutUsd: l.coutUsd, reponse: l.verif?.reponse ?? null,
  rienTrouve: l.verif?.rienTrouve ?? null, citations: l.verif?.citations ?? [],
  passages: l.passages.map((p) => ({ rang: p.rang, titre: p.titre, pages: [p.pageDebut, p.pageFin], autorite: p.autorite })),
})), null, 1), 'utf8');
console.log(`\nPage citée ${sur(bilan.pageCitee, bilan.pagesAttendues)}, document cité ${sur(bilan.documentCite, bilan.documentsAttendus)}, refus justes ${sur(bilan.refusJustes, bilan.refusAttendus)}, sans source ${bilan.sansSource}, coût moyen ${bilan.coutMoyenUsd.toFixed(4)} $.`);
console.log(`Rapport : ${path.relative(RACINE, fichier)}`);
if (bilan.erreurs) process.exit(1);
