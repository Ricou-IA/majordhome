// scripts/assistant/banc-base.mjs — banc de l'assistant, bêta « explorer la base » (edge assistant-base).
// Cadrage : docs/superpowers/specs/2026-12-04-assistant-ia-design.md § 8. Jeu : scripts/assistant/data/banc-base.json
// (attendus NON validés par Eric tant que `valide_par_eric` est faux).
//
// Le banc ne passe pas par l'edge : il rejoue la MÊME consigne avec la carte commitée et les mêmes modules purs
// (construireDemande, OUTIL_REPONSE, lireReponseModele, corrigeable, erreurPourCorrection, mettreEnForme), appelle le
// modèle, puis exécute la requête par l'API de management (SUPABASE_ACCESS_TOKEN) DANS UNE TRANSACTION EN LECTURE SEULE,
// après le même filtre de texte que la lecture de production (refuseeParLeFiltre). Rien n'est écrit en base, aucun crédit
// n'est débité. ANTHROPIC_API_KEY (.env ou environnement) n'est jamais affichée.
//
// Usage :
//   node scripts/assistant/banc-base.mjs --dry-run [--limit N] [--ids a,b]          n'appelle RIEN : taille de la consigne, coût estimé
//   node scripts/assistant/banc-base.mjs --env .env.local --releve [--ids a,b]      relève les attendus : joue les requêtes de
//                                                                                   référence du jeu (lecture seule) et écrit le jeu
//   node scripts/assistant/banc-base.mjs --env .env.local [--modele claude-haiku-5-5] [--limit N] [--ids a,b] [--relais]
//                                                                                   PAYANT : appelle le modèle (oui d'Eric requis)
// Options : --org <org CORE> (défaut Mayer), --ref <projet> (défaut production), --out <dossier> (défaut
//           scripts/assistant/out), --relais (edge ia-banc-relais, clé du serveur, garde MDH_IMPORT_SECRET).
//
// Écarts avec la production (le banc ne les reproduit pas) :
//   - la requête est jouée par le rôle de l'API de management, qui voit TOUTE la base (pas de RLS) : elle doit filtrer
//     l'entreprise elle-même, ce que la consigne exige ; une requête qui l'oublie tombe « fausse par le nombre » ;
//   - le filtre rejoué ne connaît que la liste FIXE des schémas (la production y ajoute ceux de pg_namespace) ;
//   - la correction part sans le seuil de 12 s de l'edge : le taux de réussite du banc est donc un plafond ;
//   - appel en non-flux, sans échanges précédents (chaque question est posée seule) ;
//   - les questions s'enchaînent : la première paie l'écriture du cache, les suivantes sa lecture (≈ dix fois moins).
//     Le coût d'une question ISOLÉE, celui que paie un utilisateur, est `cout_froid_usd` du rapport, pas la moyenne.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { USAGES, coutUsd, creditsDepuisCout } from '../../src/lib/ia/credits.js';
import {
  MAX_TOKENS, OUTIL_REPONSE, construireDemande, corrigeable, erreurPourCorrection, lireReponseModele,
} from '../../src/lib/assistant/question.js';
import { LIGNES_COMPTEES, mettreEnForme } from '../../src/lib/assistant/resultat.js';
import { NOTES_BASE } from '../../src/lib/assistant/notesBase.js';
import { texteDeLaCarte } from '../../src/lib/assistant/carte.js';
import { CARTE_BASE } from '../../supabase/functions/assistant-base/carteBase.js';
import { jugerReponse, lireErreurApi, refuseLeChoixForce, refuseeParLeFiltre, resumer } from './banc-regles.mjs';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.resolve(ICI, '../..');
const JEU = path.join(ICI, 'data', 'banc-base.json');
const CARACTERES_PAR_JETON = 3; // estimation --dry-run seulement
const SORTIE_TYPIQUE_JETONS = 400;
const DELAI_MS = 120_000; // = DELAI_IA_MS de l'edge
const PAUSE_MS = 500;
const TEMOINS_RELEVES = 2;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ------------------------------------------------------------------------------------------------ arguments
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const drapeau = (nom) => argv.includes(nom);
const arreter = (message) => { console.error(`Erreur : ${message}`); process.exit(1); };

const DRY = drapeau('--dry-run');
const RELEVE = drapeau('--releve');
const RELAIS = drapeau('--relais');
const LIMITE = option('--limit') ? Number(option('--limit')) : null;
const IDS = option('--ids') ? option('--ids').split(',').map((s) => s.trim()).filter(Boolean) : null;
const ORG_CORE = option('--org', '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'); // org CORE de Mayer
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const MODELE = option('--modele', USAGES.question_base.modele);
const SORTIE = path.resolve(RACINE, option('--out', 'scripts/assistant/out'));
if (LIMITE !== null && (!Number.isInteger(LIMITE) || LIMITE < 1)) arreter('--limit doit être un entier positif');
if (!UUID.test(ORG_CORE)) arreter('--org doit être un identifiant d’organisation');
if (DRY && RELEVE) arreter('--dry-run et --releve ne vont pas ensemble');

function lireEnv(fichier) {
  if (!fichier || !fs.existsSync(fichier)) return {};
  return Object.fromEntries(fs.readFileSync(fichier, 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
}
const env = lireEnv(option('--env') ? path.resolve(option('--env')) : null);
const CLE_ANTHROPIC = process.env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY || '';
const SECRET_RELAIS = process.env.MDH_IMPORT_SECRET || env.MDH_IMPORT_SECRET || '';
const JETON_API = process.env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN || '';
if (!DRY && !JETON_API) arreter('--env <fichier .env avec SUPABASE_ACCESS_TOKEN> requis (lecture seule de la base)');
if (!DRY && !RELEVE && RELAIS && !SECRET_RELAIS) arreter('MDH_IMPORT_SECRET absent : nécessaire pour --relais');
if (!DRY && !RELEVE && !RELAIS && !CLE_ANTHROPIC) arreter('ANTHROPIC_API_KEY absente (environnement ou fichier --env). Vérifier le script avec --dry-run.');
// URL de remplacement (essai contre un faux serveur) : acceptée seulement vers localhost, pour que la clé ne parte pas ailleurs.
const URL_API = DRY || RELEVE ? '' : (() => {
  if (RELAIS) return `https://${REF}.supabase.co/functions/v1/ia-banc-relais`;
  const brute = process.env.ANTHROPIC_BASE_URL;
  if (!brute) return 'https://api.anthropic.com';
  let hote = '';
  try { hote = new URL(brute).hostname; } catch { /* refusé plus bas */ }
  if (hote !== 'localhost' && hote !== '127.0.0.1') arreter('ANTHROPIC_BASE_URL n’est acceptée que vers localhost ou 127.0.0.1');
  return brute.replace(/\/+$/, '');
})();

// ------------------------------------------------------------------------------------------------ base (lecture seule)
// Première instruction de chaque envoi : la transaction passe en lecture seule (elle ne peut plus redevenir
// inscriptible) et reçoit le délai de la lecture de production. L'API joue l'envoi en UNE transaction (prouvé par
// scripts/documents/essai-en-prod.mjs) et rend les lignes de la dernière instruction.
const TETE_LECTURE_SEULE = "select set_config('transaction_read_only', 'on', true), set_config('statement_timeout', '5000', true)";

/** Une instruction SELECT, en lecture seule. Rend { lignes } ou { erreur: { code, message } }. */
async function lireBase(requete) {
  if (/;/.test(requete)) return { erreur: { code: '42501', message: 'requete_refusee' } }; // une seule instruction, jamais deux
  let r;
  try {
    r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${JETON_API}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: `${TETE_LECTURE_SEULE}\n;\n${requete.trim()}` }),
    });
  } catch {
    return { erreur: { code: '', message: 'réseau' } };
  }
  const texte = await r.text();
  let corps = null;
  try { corps = JSON.parse(texte); } catch { /* corps non JSON : panne */ }
  if (!r.ok) return { erreur: lireErreurApi(corps?.message ?? texte.slice(0, 500)) };
  return { lignes: Array.isArray(corps) ? corps : [] };
}

/** Exécute la requête du modèle comme la lecture de production : filtre de texte, puis au plus LIGNES_COMPTEES + 1 lignes. */
async function executer(sql) {
  if (refuseeParLeFiltre(sql)) return { error: { code: '42501', message: 'requete_refusee' }, data: null };
  const lu = await lireBase(`select * from (${sql}) as resultat limit ${LIGNES_COMPTEES + 1}`);
  if (lu.erreur) return { error: lu.erreur, data: null };
  return { error: null, data: { lignes: lu.lignes, nombre: lu.lignes.length } };
}

// ------------------------------------------------------------------------------------------------ modèle
const CARTE_TEXTE = texteDeLaCarte(CARTE_BASE);
const aujourdhuiParis = () => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date());

function consigne(question, orgMajordhome, correction = null) {
  return construireDemande({
    carteTexte: CARTE_TEXTE, notes: [...NOTES_BASE], orgCore: ORG_CORE, orgMajordhome, aujourdhui: aujourdhuiParis(),
    echanges: [], question, correction,
  });
}

/**
 * Appel direct à l'API (pas de SDK dans package.json : seul l'edge l'utilise). Comme l'edge : choix d'outil forcé
 * d'abord, puis choix libre si le modèle refuse le choix forcé (400, rien de facturé).
 */
async function appeler({ system, blocs }, choix = 'force') {
  const debut = performance.now();
  const ctrl = new AbortController();
  const minuterie = setTimeout(() => ctrl.abort(), DELAI_MS);
  let r;
  try {
    r = await fetch(RELAIS ? URL_API : `${URL_API}/v1/messages`, {
      method: 'POST',
      headers: RELAIS
        ? { authorization: `Bearer ${SECRET_RELAIS}`, 'content-type': 'application/json' }
        : { 'x-api-key': CLE_ANTHROPIC, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODELE, max_tokens: MAX_TOKENS, system, messages: [{ role: 'user', content: blocs }],
        tools: [OUTIL_REPONSE], tool_choice: choix === 'force' ? { type: 'tool', name: OUTIL_REPONSE.name } : { type: 'auto' },
      }),
      signal: ctrl.signal,
    });
  } catch (e) {
    return { ok: false, erreur: e?.name === 'AbortError' ? `délai de ${DELAI_MS} ms dépassé` : 'réseau', dureeMs: performance.now() - debut };
  } finally {
    clearTimeout(minuterie);
  }
  const dureeMs = performance.now() - debut;
  const texte = await r.text();
  if (choix === 'force' && refuseLeChoixForce(r.status, texte)) {
    const suite = await appeler({ system, blocs }, 'auto');
    return { ...suite, dureeMs: suite.dureeMs + dureeMs };
  }
  if (!r.ok) return { ok: false, erreur: `HTTP ${r.status} : ${texte.slice(0, 200).replace(/\s+/g, ' ')}`, dureeMs };
  let corps;
  try { corps = JSON.parse(texte); } catch { return { ok: false, erreur: 'réponse non JSON', dureeMs }; }
  if (corps.stop_reason === 'refusal') return { ok: false, erreur: 'refus du modèle', dureeMs, usage: corps.usage ?? null };
  const outil = (Array.isArray(corps.content) ? corps.content : []).find((b) => b?.type === 'tool_use' && b?.name === OUTIL_REPONSE.name);
  return { ok: true, entree: outil ? outil.input : null, usage: corps.usage ?? null, dureeMs };
}

/** Une question, comme l'edge : la requête, puis une seule correction si la base la refuse pour une erreur de requête. */
async function poser(q, orgMajordhome) {
  const usages = [];
  let dureeMs = 0;
  const interroger = async (correction) => {
    const r = await appeler(consigne(q.question, orgMajordhome, correction));
    dureeMs += r.dureeMs;
    if (r.usage) usages.push(r.usage);
    return r;
  };
  const cout = () => {
    const couts = usages.map((u) => coutUsd(MODELE, u));
    return couts.length > 0 && couts.every((c) => typeof c === 'number') ? couts.reduce((a, b) => a + b, 0) : null;
  };
  const rendre = (obtenu, extra = {}) => ({ obtenu, duree_ms: Math.round(dureeMs), cout_usd: cout(), appels: usages.length, ...extra });
  const echec = (erreur) => rendre({ impossible: false, erreur, nombre: 0, lignes: [] });

  const premier = await interroger(null);
  if (!premier.ok) return echec(`modèle : ${premier.erreur}`);
  let reponse = lireReponseModele(premier.entree);
  if (!reponse.ok) return echec('réponse illisible');
  let lecture = { data: null, error: null };
  let corrigee = false;
  if (!reponse.impossible) {
    const lire = async (sql) => {
      const debut = performance.now();
      const lu = await executer(sql);
      dureeMs += performance.now() - debut;
      return lu;
    };
    lecture = await lire(reponse.sql);
    if (lecture.error && corrigeable(lecture.error)) {
      const second = await interroger({ requete: reponse.sql, erreur: erreurPourCorrection(lecture.error) });
      const corrige = second.ok ? lireReponseModele(second.entree) : null;
      if (corrige && corrige.ok) {
        corrigee = true;
        reponse = corrige;
        lecture = corrige.impossible ? { data: null, error: null } : await lire(corrige.sql);
      }
    }
  }
  const extra = { comprehension: reponse.comprehension, requete: reponse.impossible ? '' : reponse.sql, raison: reponse.raison, corrigee };
  if (reponse.impossible) return rendre({ impossible: true, erreur: null, nombre: 0, lignes: [] }, extra);
  if (lecture.error) return rendre({ impossible: false, erreur: `${lecture.error.code} : ${lecture.error.message}`.slice(0, 500), nombre: 0, lignes: [] }, extra);
  const forme = mettreEnForme(lecture.data);
  return rendre({ impossible: false, erreur: null, nombre: lecture.data.nombre, lignes: lecture.data.lignes }, { ...extra, colonnes: forme.colonnes });
}

// ------------------------------------------------------------------------------------------------ jeu de questions
const jeu = JSON.parse(fs.readFileSync(JEU, 'utf8'));
let questions = jeu.questions;
if (IDS) questions = questions.filter((q) => IDS.includes(q.id));
if (LIMITE) questions = questions.slice(0, LIMITE);
if (questions.length === 0) arreter('aucune question retenue');

async function orgMajordhomeDe(orgCore) {
  const lu = await lireBase(`select id from majordhome.organizations where core_org_id = '${orgCore}'`);
  if (lu.erreur || typeof lu.lignes[0]?.id !== 'string') arreter('organisation majordhome introuvable (lecture de la base)');
  return lu.lignes[0].id;
}

/** --releve : joue chaque requête de référence (écrite et relue à la main) et écrit l'attendu daté dans le jeu. */
async function relever() {
  const orgMdh = await orgMajordhomeDe(ORG_CORE);
  for (const q of questions) {
    if (q.attendu?.impossible === true || !q.requete_reference) { console.log(`${q.id} : rien à relever`); continue; }
    const sql = q.requete_reference.replaceAll('{ORG_CORE}', ORG_CORE).replaceAll('{ORG_MDH}', orgMdh);
    const lu = await lireBase(sql);
    if (lu.erreur) arreter(`${q.id} : requête de référence en erreur (${lu.erreur.code} : ${lu.erreur.message.slice(0, 200)})`);
    if (typeof q.attendu.valeur !== 'undefined') {
      const valeur = Number(Object.values(lu.lignes[0] ?? {})[0]);
      if (!Number.isFinite(valeur)) arreter(`${q.id} : la requête de référence ne rend pas une valeur`);
      q.attendu.valeur = valeur;
      console.log(`${q.id} : valeur ${valeur}`);
    } else {
      q.attendu.nombre = Math.min(lu.lignes.length, LIGNES_COMPTEES + 1); // le banc ne compte pas au-delà, comme la lecture
      const colonne = q.attendu.colonne_temoin;
      if (colonne) {
        const presents = new Set(lu.lignes.map((l) => l[colonne]).filter((v) => typeof v === 'string'));
        const gardes = (q.attendu.temoins ?? []).filter((t) => presents.has(t));
        q.attendu.temoins = [...gardes, ...[...presents].sort().filter((t) => !gardes.includes(t))].slice(0, TEMOINS_RELEVES);
      }
      console.log(`${q.id} : ${lu.lignes.length} lignes, ${q.attendu.temoins?.length ?? 0} témoin(s)`);
    }
    await new Promise((ok) => setTimeout(ok, PAUSE_MS));
  }
  jeu.releve_le = aujourdhuiParis();
  jeu.valide_par_eric = false; // un nouveau relevé est à faire relire
  fs.writeFileSync(JEU, `${JSON.stringify(jeu, null, 2)}\n`);
  console.log(`Attendus relevés le ${jeu.releve_le} : ${path.relative(RACINE, JEU)} (valide_par_eric remis à faux).`);
}

function essaiASec() {
  const { system, blocs } = consigne(questions[0].question, '00000000-0000-4000-8000-000000000000');
  const caracteres = system.length + blocs.reduce((n, b) => n + String(b.text ?? '').length, 0);
  const jetons = Math.ceil(caracteres / CARACTERES_PAR_JETON);
  const usdPremiere = coutUsd(MODELE, { cache_creation_input_tokens: jetons, output_tokens: SORTIE_TYPIQUE_JETONS });
  const usdSuivante = coutUsd(MODELE, { cache_read_input_tokens: jetons, output_tokens: SORTIE_TYPIQUE_JETONS });
  console.log(`Essai à sec : rien n'est appelé.`);
  console.log(`Modèle ${MODELE} · carte du ${CARTE_BASE.date} · ${questions.length} question(s)`);
  console.log(`Consigne : ${caracteres} caractères, soit ≈ ${jetons} jetons (à ${CARACTERES_PAR_JETON} caractères par jeton)`);
  if (usdPremiere === null) { console.log('Tarif du modèle inconnu du registre : coût non estimé.'); return; }
  const total = usdPremiere + usdSuivante * (questions.length - 1);
  console.log(`Coût estimé d'une question isolée (cache froid) : ${usdPremiere.toFixed(4)} $, soit ≈ ${creditsDepuisCout(usdPremiere)} crédit(s) : c'est ce que paie un utilisateur.`);
  console.log(`Banc entier ≈ ${total.toFixed(2)} $ sans correction, au plus le double (les questions enchaînées relisent le cache : ${usdSuivante.toFixed(4)} $ chacune).`);
}

async function jouer() {
  if (jeu.valide_par_eric !== true) console.warn('Attention : attendus NON validés par Eric (valide_par_eric = false).');
  const orgMdh = await orgMajordhomeDe(ORG_CORE);
  const resultats = [];
  for (const q of questions) {
    const r = await poser(q, orgMdh);
    const jugement = jugerReponse(q.attendu, r.obtenu);
    resultats.push({ id: q.id, question: q.question, attendu_impossible: q.attendu?.impossible === true, ...jugement, ...r, obtenu: { ...r.obtenu, lignes: undefined } });
    console.log(`${jugement.juste ? 'JUSTE' : 'FAUX '} ${q.id} — ${jugement.raison} (${r.duree_ms} ms${r.cout_usd === null ? '' : `, ${r.cout_usd.toFixed(4)} $`})`);
    await new Promise((ok) => setTimeout(ok, PAUSE_MS));
  }
  const resume = resumer(resultats);
  fs.mkdirSync(SORTIE, { recursive: true });
  const base = path.join(SORTIE, `banc-base_${aujourdhuiParis()}_${MODELE}`);
  fs.writeFileSync(`${base}.json`, `${JSON.stringify({ modele: MODELE, carte_du: CARTE_BASE.date, releve_le: jeu.releve_le, valide_par_eric: jeu.valide_par_eric === true, resume, resultats }, null, 2)}\n`);
  const md = [
    `# Banc de l'assistant (base) — ${aujourdhuiParis()} — ${MODELE}`, '',
    `Carte du ${CARTE_BASE.date}, attendus relevés le ${jeu.releve_le}${jeu.valide_par_eric === true ? '' : ' (NON validés par Eric)'}.`, '',
    `- Justes : ${resume.justes} sur ${resume.questions}`,
    `- Requêtes exécutées sans erreur : ${resume.executables}`,
    `- « Impossible » à raison : ${resume.impossibles_justes}`,
    `- Durée : médiane ${resume.duree_p50} ms, 95e centile ${resume.duree_p95} ms`,
    `- Coût d'une question isolée (cache froid, première question du banc) : ${resume.cout_froid_usd === null ? 'inconnu' : `${resume.cout_froid_usd.toFixed(4)} $, soit ${creditsDepuisCout(resume.cout_froid_usd)} crédit(s)`}`,
    `- Coût moyen du banc (cache chaud, NON représentatif d'une question isolée) : ${resume.cout_moyen_usd === null ? 'inconnu' : `${resume.cout_moyen_usd} $`}`, '',
    '| Question | Verdict | Raison | Appels | Durée (ms) |', '|---|---|---|---|---|',
    ...resultats.map((r) => `| ${r.id} | ${r.juste ? 'juste' : 'FAUX'} | ${r.raison} | ${r.appels} | ${r.duree_ms} |`), '',
  ].join('\n');
  fs.writeFileSync(`${base}.md`, md);
  console.log(`\n${resume.justes} justes sur ${resume.questions}. Rapport : ${path.relative(RACINE, base)}.md`);
}

if (DRY) essaiASec();
else if (RELEVE) await relever();
else await jouer();
