// scripts/ia/banc-notice.mjs — banc d'évaluation de « Demander à la notice » (edge ia-notice).
// Spec : docs/superpowers/specs/2026-11-28-socle-ia-notice-sav-design.md § 6.4. Jeu de questions : scripts/ia/data/banc-notice.json
// (attendus NON validés par Eric tant que `valide_par_eric` est faux).
//
// Le banc ne passe pas par l'edge : il rejoue la MÊME consigne avec les mêmes modules purs (construireConsigneNotice,
// verifierReponse, OUTIL_REPONSE, assemblerDocuments, choisirMethode, coutUsd) et appelle claude-haiku-5-5 avec l'outil
// forcé `repondre`. Rien n'est écrit en base, aucun crédit n'est débité. Les lectures de la base sont des SELECT (API de
// management, SUPABASE_ACCESS_TOKEN de .env.local) ; ANTHROPIC_API_KEY (.env.local ou environnement) n'est jamais affichée.
//
// Usage :
//   node scripts/ia/banc-notice.mjs --dry-run --source local --pdf-dir <dossier de PDF> [--limit N] [--ids a,b]
//   node scripts/ia/banc-notice.mjs --source local --pdf-dir <dossier> [--limit N]        (appelle l'API : ANTHROPIC_API_KEY requise)
//   … --relais : passe par l'edge temporaire ia-banc-relais (clé du serveur, MDH_IMPORT_SECRET de .env.local)
//   node scripts/ia/banc-notice.mjs --source base [--limit N]                              (après mise en service : texte vérifié
//                                                                                           de majordhome.document_textes)
// Options : --env <fichier .env> (défaut .env.local), --ref <project_ref> (défaut prod), --org <org CORE> (défaut Mayer),
//           --model <modèle> (défaut USAGES.question_notice.modele), --out <dossier> (défaut scripts/ia/out).
//
// Écarts avec la production (le banc ne les reproduit pas) :
//   - appel en non-flux (l'edge appelle le SDK en flux) ; durées donc comparables à l'ordre de grandeur seulement ;
//   - nomenclature lue sans filtre org_id (par id de modèle) ;
//   - --source local : un seul document par question (celui du jeu), pas les autres documents du modèle ;
//   - le coût de PRÉPARATION d'un document (lecture par l'image) n'est pas mesuré ;
//   - ANTHROPIC_BASE_URL (essai local) n'est acceptée que vers localhost ou 127.0.0.1.
// --source local : texte des PDF locaux par PyMuPDF (`python -I scripts/ia/extraire-pdf.py`), puis choisirMethode comme l'edge.
//   Écarts assumés avec la production : l'edge lit la couche texte avec unpdf (pdf.js), pas PyMuPDF ; les pages à lire par
//   l'image (pagesALire) ne sont PAS envoyées et sont rapportées « ignorées » (le banc ne transcrit pas) ; seul le document
//   du jeu de questions est joint (pas les autres documents du modèle).
// --source base : texte vérifié lu par document_textes_lire pour les documents du modèle rangés par contenu (relevés du
//   site du fabricant, empreinte etag:…) ; un document déposé à la main (empreinte sha256) n'est pas lu par le banc.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cle } from '../../src/lib/catalogue/nomenclature.js';
import { USAGES, coutUsd, creditsDepuisCout } from '../../src/lib/ia/credits.js';
import { choisirMethode } from '../../src/lib/ia/lisibilite.js';
import { OUTIL_REPONSE, construireConsigneNotice, verifierReponse } from '../../src/lib/ia/reponseNotice.js';
import {
  PLAFOND_CARACTERES, assemblerDocuments, creditsMaxQuestion, documentsUtilisables, empreinteReleve,
} from '../../supabase/functions/ia-notice/gardes.js';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.resolve(ICI, '../..');
const MAX_TOKENS_QUESTION = 4096; // = MAX_TOKENS_QUESTION de ia-notice/index.ts
const CARACTERES_PAR_JETON = 3; // = gardes.js (estimation de la réservation)
const SORTIE_TYPIQUE_JETONS = 500; // réponse courte observée : sert à l'estimation --dry-run seulement
const DELAI_MS = 120_000; // = DELAI_IA_MS de l'edge
const PAUSE_MS = 500;

// ------------------------------------------------------------------------------------------------ arguments
const argv = process.argv.slice(2);
const option = (nom, defaut = null) => {
  const i = argv.indexOf(nom);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : defaut;
};
const drapeau = (nom) => argv.includes(nom);

const SOURCE = option('--source', 'local');
const DRY = drapeau('--dry-run');
const LIMITE = option('--limit') ? Number(option('--limit')) : null;
const IDS = option('--ids') ? option('--ids').split(',').map((s) => s.trim()).filter(Boolean) : null;
const PDF_DIR = option('--pdf-dir');
const ENV_FICHIER = path.resolve(RACINE, option('--env', '.env.local'));
const REF = option('--ref', 'ejqqqwudmizqisdkxohw');
const ORG = option('--org', '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1'); // org CORE de Mayer
const MODELE = option('--model', USAGES.question_notice.modele);
// --relais : l'appel part par l'edge ia-banc-relais, qui utilise le secret ANTHROPIC_API_KEY du serveur (jamais lu ici) ;
// garde = MDH_IMPORT_SECRET de .env.local.
const RELAIS = drapeau('--relais');
// URL de remplacement (essai sans clé contre un faux serveur) : acceptée seulement vers localhost ou 127.0.0.1, pour que
// la clé ne parte jamais vers un autre hôte.
const URL_API = (() => {
  if (RELAIS) return `https://${REF}.supabase.co/functions/v1/ia-banc-relais`;
  const brute = process.env.ANTHROPIC_BASE_URL;
  if (!brute) return 'https://api.anthropic.com';
  let hote = '';
  try { hote = new URL(brute).hostname; } catch { /* refusé plus bas */ }
  if (hote !== 'localhost' && hote !== '127.0.0.1') arreter('ANTHROPIC_BASE_URL n’est acceptée que vers localhost ou 127.0.0.1 (la clé ne part pas ailleurs)');
  return brute.replace(/\/+$/, '');
})();
const SORTIE = path.resolve(RACINE, option('--out', 'scripts/ia/out'));

if (!['local', 'base'].includes(SOURCE)) arreter(`--source doit valoir local ou base (reçu : ${SOURCE})`);
if (SOURCE === 'local' && !PDF_DIR) arreter('--source local demande --pdf-dir <dossier des PDF>');
if (LIMITE !== null && (!Number.isInteger(LIMITE) || LIMITE < 1)) arreter('--limit doit être un entier positif');

function arreter(message) {
  console.error(`Erreur : ${message}`);
  process.exit(1);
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
const env = lireEnv(ENV_FICHIER);
const TOKEN_MGMT = process.env.SUPABASE_ACCESS_TOKEN || env.SUPABASE_ACCESS_TOKEN || '';
const CLE_ANTHROPIC = process.env.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY || '';
const SECRET_RELAIS = process.env.MDH_IMPORT_SECRET || env.MDH_IMPORT_SECRET || '';
if (!DRY && RELAIS && !SECRET_RELAIS) arreter(`MDH_IMPORT_SECRET absent (${path.basename(ENV_FICHIER)}) : nécessaire pour --relais`);
if (!DRY && !RELAIS && !CLE_ANTHROPIC) {
  arreter(`ANTHROPIC_API_KEY absente (environnement ou ${path.basename(ENV_FICHIER)}). Vérifier le script avec --dry-run, qui n'appelle pas l'API.`);
}

// ------------------------------------------------------------------------------------------------ base (lecture seule)
/** SELECT par l'API de management : lecture seule, aucune écriture. */
async function sql(requete) {
  if (!TOKEN_MGMT) throw new Error(`SUPABASE_ACCESS_TOKEN absent de ${path.basename(ENV_FICHIER)} : lecture de la base impossible`);
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN_MGMT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: requete }),
  });
  const corps = await r.text();
  if (!r.ok) throw new Error(`API de management ${r.status} : ${corps.slice(0, 300)}`);
  return JSON.parse(corps);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const litteral = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function chargerModeles(ids) {
  for (const id of ids) if (!UUID.test(id)) throw new Error(`equipment_model_id invalide dans le jeu de questions : ${id}`);
  const liste = ids.map(litteral).join(',');
  const modeles = await sql(`select id, brand, reference, name from majordhome.equipment_models where id in (${liste})`);
  const lignes = await sql(
    `select equipment_model_id, id, repere, piece_reference, piece_name from public.majordhome_equipment_model_parts `
    + `where equipment_model_id in (${liste}) order by equipment_model_id, position, id`,
  );
  const parModele = new Map();
  for (const m of modeles) parModele.set(m.id, { ...m, nomenclature: [] });
  for (const l of lignes) parModele.get(l.equipment_model_id)?.nomenclature.push(l);
  return parModele;
}

/** Documents lus par l'edge pour un modèle, avec leur texte vérifié (--source base). */
async function documentsDeBase(modeleId) {
  const lignes = await sql(
    `select id, document_type, label, file_name, storage_path, mime_type, created_at from majordhome.equipment_documents `
    + `where equipment_model_id = ${litteral(modeleId)} and org_id = ${litteral(ORG)}`,
  );
  const vus = new Set();
  const docs = documentsUtilisables(lignes).filter((d) => (vus.has(d.storage_path) ? false : vus.add(d.storage_path)));
  const identifies = docs.map((d) => ({ d, empreinte: empreinteReleve(d.storage_path) }));
  const ecartes = identifies.filter((x) => !x.empreinte).map((x) => `${x.d.label || x.d.file_name} (document déposé : empreinte sha256, non lu par le banc)`);
  const empreintes = identifies.flatMap((x) => (x.empreinte ? [x.empreinte] : []));
  let textes = [];
  if (empreintes.length) {
    const tableau = `array[${empreintes.map(litteral).join(',')}]::text[]`;
    try {
      const r = await sql(`select public.document_textes_lire(${tableau}, ${litteral(ORG)}::uuid) as r`);
      textes = Array.isArray(r?.[0]?.r) ? r[0].r : [];
    } catch (e) {
      throw new Error(`document_textes_lire inaccessible (migrations 20261130_2 et _3 appliquées ?) : ${e.message}`);
    }
  }
  const documents = [];
  const notes = [...ecartes];
  for (const x of identifies) {
    if (!x.empreinte) continue;
    const t = textes.find((l) => l.empreinte === x.empreinte && l.portee === 'commun');
    const titre = x.d.label?.trim() || x.d.file_name?.trim() || 'Document';
    if (!t || t.statut !== 'pret') { notes.push(`${titre} : texte ${t ? t.statut : 'jamais préparé'}`); continue; }
    documents.push({ id: x.d.id, titre, pages: [...(t.pages ?? [])].sort((a, b) => a.page - b.page) });
  }
  return { documents, notes };
}

// ------------------------------------------------------------------------------------------------ PDF locaux
/** Document d'une question en --source local : texte PyMuPDF puis choisirMethode (comme l'edge). */
function documentLocal(question) {
  const fichier = path.resolve(PDF_DIR, question.pdf_local);
  if (!fs.existsSync(fichier)) throw new Error(`PDF introuvable : ${fichier}`);
  const sortie = execFileSync('python', ['-I', path.join(ICI, 'extraire-pdf.py'), fichier], { maxBuffer: 1 << 30 });
  const brutes = JSON.parse(sortie.toString('utf8'));
  const choix = choisirMethode(brutes);
  const pages = choix.pages.flatMap((t, i) => (t ? [{ page: i + 1, texte: t }] : []));
  const notes = [];
  if (choix.pagesALire.length) notes.push(`${choix.pagesALire.length} page(s) à lire par l'image, ignorées par le banc : ${choix.pagesALire.join(', ')}`);
  if (choix.qualite.pagesEtrangeres) notes.push(`${choix.qualite.pagesEtrangeres} page(s) étrangère(s) écartée(s)`);
  return { documents: [{ id: `local-${question.pdf_local}`, titre: question.document_titre || question.pdf_local, pages }], notes, nbPages: brutes.length };
}

// ------------------------------------------------------------------------------------------------ consigne (miroir de consigneQuestion de l'edge)
/** Même assemblage que consigneQuestion de supabase/functions/ia-notice/index.ts. */
function construire(question, modele, docs) {
  const { documents, tronque } = assemblerDocuments(docs.map((d) => ({ ...d })), PLAFOND_CARACTERES);
  const { system, blocs } = construireConsigneNotice({
    appareil: { marque: modele?.brand ?? undefined, nom: modele?.name ?? undefined, reference: modele?.reference ?? undefined },
    documents,
    nomenclature: (modele?.nomenclature ?? []).map((l) => ({ repere: l.repere, reference: l.piece_reference, designation: l.piece_name })),
    demande: question.question,
  });
  const caracteresDocuments = blocs[0].text.length;
  const caracteresReste = system.length + blocs.slice(1).reduce((n, b) => n + b.text.length, 0);
  const creditsMax = creditsMaxQuestion({ caracteresDocuments, caracteresReste, maxTokens: MAX_TOKENS_QUESTION });
  const jetonsDocuments = Math.ceil(caracteresDocuments / CARACTERES_PAR_JETON);
  const jetonsReste = Math.ceil(caracteresReste / CARACTERES_PAR_JETON) + 500;
  // Estimation avec écriture du cache (premier appel d'un modèle) puis lecture du cache (suivants).
  const usdEcriture = coutUsd(MODELE, { cache_creation_input_tokens: jetonsDocuments, input_tokens: jetonsReste, output_tokens: SORTIE_TYPIQUE_JETONS });
  const usdLecture = coutUsd(MODELE, { cache_read_input_tokens: jetonsDocuments, input_tokens: jetonsReste, output_tokens: SORTIE_TYPIQUE_JETONS });
  return { documents, tronque, system, blocs, creditsMax, jetonsDocuments, jetonsReste, usdEcriture, usdLecture };
}

// ------------------------------------------------------------------------------------------------ appel du modèle
/** Appel direct à l'API (le banc est un script Node : pas de SDK dans package.json, seul l'edge l'utilise). */
async function appeler({ system, blocs }) {
  const debut = performance.now();
  const lancer = async (choix) => {
    const ctrl = new AbortController();
    const minuterie = setTimeout(() => ctrl.abort(), DELAI_MS);
    try {
      return await fetch(RELAIS ? URL_API : `${URL_API}/v1/messages`, {
        method: 'POST',
        headers: RELAIS
          ? { authorization: `Bearer ${SECRET_RELAIS}`, 'content-type': 'application/json' }
          : { 'x-api-key': CLE_ANTHROPIC, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: MODELE, max_tokens: MAX_TOKENS_QUESTION, system,
          messages: [{ role: 'user', content: blocs }],
          tools: [OUTIL_REPONSE],
          tool_choice: choix === 'force' ? { type: 'tool', name: OUTIL_REPONSE.name } : { type: 'auto' },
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
      if (/tool_choice/i.test(t)) r = await lancer('auto'); // même repli que l'edge
    }
  } catch (e) {
    return { ok: false, erreur: e?.name === 'AbortError' ? `délai de ${DELAI_MS} ms dépassé` : 'réseau', dureeMs: performance.now() - debut };
  }
  const dureeMs = performance.now() - debut;
  const texte = await r.text();
  if (!r.ok) return { ok: false, erreur: `HTTP ${r.status} : ${texte.slice(0, 200).replace(/\s+/g, ' ')}`, dureeMs };
  let corps;
  try { corps = JSON.parse(texte); } catch { return { ok: false, erreur: 'réponse non JSON', dureeMs }; }
  if (corps.stop_reason === 'refusal') return { ok: false, erreur: 'refus du modèle (refusal)', dureeMs, usage: corps.usage };
  const contenu = Array.isArray(corps.content) ? corps.content : [];
  const outil = contenu.find((b) => b?.type === 'tool_use' && b?.name === OUTIL_REPONSE.name);
  const brut = contenu.filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).join('\n');
  return { ok: true, entree: outil ? outil.input : brut, usage: corps.usage ?? null, dureeMs, stopReason: corps.stop_reason ?? null };
}

// ------------------------------------------------------------------------------------------------ notation
/** Compare la réponse vérifiée à l'attendu. `null` = critère non applicable. */
function noter(question, verif, documents) {
  const a = question.attendu ?? {};
  const resultat = { references: null, page: null, document: null, refus: null };
  if (!verif.ok) return { ...resultat, illisible: true, reussi: false };
  if (a.absent === true) {
    resultat.refus = verif.rienTrouve === true;
  } else {
    resultat.refus = verif.rienTrouve !== true; // faux refus = échec
    if (Array.isArray(a.references) && a.references.length) {
      const trouvees = new Set(verif.pieces.filter((p) => p.statut === 'trouvee').map((p) => cle(p.reference)));
      resultat.references = a.references.every((r) => trouvees.has(cle(r)));
    }
    if (Number.isInteger(a.page)) resultat.page = verif.citations.some((c) => Math.abs(c.page - a.page) <= 1);
    if (a.document_contient) {
      const morceau = a.document_contient.toLowerCase();
      resultat.document = verif.citations.some((c) => (documents[c.document - 1]?.titre ?? '').toLowerCase().includes(morceau));
    }
  }
  const criteres = Object.values(resultat).filter((v) => typeof v === 'boolean');
  return { ...resultat, illisible: false, reussi: criteres.every(Boolean) };
}

const centile = (valeurs, p) => {
  if (!valeurs.length) return null;
  const t = [...valeurs].sort((x, y) => x - y);
  return t[Math.min(t.length - 1, Math.max(0, Math.ceil((p / 100) * t.length) - 1))];
};
const usd = (v) => (v == null ? '—' : `${v.toFixed(4)} $`);
const pastille = (v) => (v === null ? '·' : v ? 'oui' : 'NON');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------------------------------------ programme
const jeu = JSON.parse(fs.readFileSync(path.join(ICI, 'data/banc-notice.json'), 'utf8'));
let questions = jeu.questions;
if (IDS) questions = questions.filter((q) => IDS.includes(q.id));
if (LIMITE) questions = questions.slice(0, LIMITE);
if (!questions.length) arreter('aucune question à passer (filtre --ids / --limit)');

console.log(`Banc « Demander à la notice » — ${DRY ? 'DRY-RUN (aucun appel à l\'API)' : 'appel réel de ' + MODELE}`);
console.log(`Source : ${SOURCE}${SOURCE === 'local' ? ` (${PDF_DIR})` : ` (org ${ORG})`} · ${questions.length} question(s) · attendus validés par Eric : ${questions.filter((q) => q.valide_par_eric).length}/${questions.length}\n`);

const modeles = await chargerModeles([...new Set(questions.map((q) => q.equipment_model_id))]).catch((e) => {
  console.error(`Nomenclature illisible (${e.message}). Poursuite sans nomenclature : les références seront « à vérifier ».`);
  return new Map();
});
const cacheDocs = new Map();
const lignes = [];

for (const q of questions) {
  const ligne = { id: q.id, modele: q.modele, question: q.question, attendu: q.attendu, valide_par_eric: q.valide_par_eric === true, notes: [] };
  lignes.push(ligne);
  try {
    const modele = modeles.get(q.equipment_model_id) ?? null;
    if (!modele) ligne.notes.push('modèle introuvable en base : consigne sans nomenclature');
    else if (!modele.nomenclature.length) ligne.notes.push('nomenclature vide');
    const cleDoc = SOURCE === 'local' ? q.pdf_local : q.equipment_model_id;
    if (!cacheDocs.has(cleDoc)) cacheDocs.set(cleDoc, SOURCE === 'local' ? documentLocal(q) : await documentsDeBase(q.equipment_model_id));
    const src = cacheDocs.get(cleDoc);
    ligne.notes.push(...src.notes);
    const c = construire(q, modele, src.documents);
    Object.assign(ligne, {
      documents: c.documents.map((d) => ({ titre: d.titre, pages: d.pages.length })), tronque: c.tronque,
      jetonsDocuments: c.jetonsDocuments, jetonsReste: c.jetonsReste, creditsReserves: c.creditsMax,
      usdEstimeEcriture: c.usdEcriture, usdEstimeLecture: c.usdLecture,
    });
    if (!c.documents.length) { ligne.erreur = 'aucun texte lisible pour ce modèle'; ligne.reussi = false; continue; }
    if (DRY) continue;

    const appel = await appeler(c);
    ligne.dureeMs = Math.round(appel.dureeMs);
    if (appel.usage) {
      ligne.usage = appel.usage;
      ligne.usd = coutUsd(MODELE, appel.usage);
      ligne.credits = ligne.usd == null ? null : creditsDepuisCout(ligne.usd);
    }
    if (!appel.ok) { ligne.erreur = appel.erreur; ligne.reussi = false; continue; }
    const verif = verifierReponse(appel.entree, { documents: c.documents, nomenclature: modele?.nomenclature ?? [] });
    Object.assign(ligne, noter(q, verif, c.documents));
    ligne.reponse = verif.ok
      ? { texte: verif.reponse, rien_trouve: verif.rienTrouve, citations: verif.citations, pieces: verif.pieces.map((p) => ({ reference: p.reference, statut: p.statut })), etapes: verif.etapes.length }
      : { illisible: true, brut: String(verif.brut).slice(0, 500) };
    await dormir(PAUSE_MS);
  } catch (e) {
    ligne.erreur = e.message;
    ligne.reussi = false;
  }
}

// ------------------------------------------------------------------------------------------------ rapport
const appelees = lignes.filter((l) => l.dureeMs != null);
const durees = appelees.map((l) => l.dureeMs);
const couts = appelees.map((l) => l.usd).filter((v) => typeof v === 'number');
const critere = (nom) => {
  const evalues = lignes.filter((l) => typeof l[nom] === 'boolean');
  return { reussis: evalues.filter((l) => l[nom]).length, sur: evalues.length };
};
const estimes = lignes.filter((l) => typeof l.usdEstimeEcriture === 'number');
const synthese = DRY
  ? {
    questions: lignes.length,
    sans_texte: lignes.filter((l) => l.erreur).length,
    estimation_usd_par_question_cache_ecrit: estimes.length ? estimes.reduce((s, l) => s + l.usdEstimeEcriture, 0) / estimes.length : null,
    estimation_usd_par_question_cache_lu: estimes.length ? estimes.reduce((s, l) => s + l.usdEstimeLecture, 0) / estimes.length : null,
    estimation_usd_total_pire_cas: estimes.reduce((s, l) => s + l.usdEstimeEcriture, 0),
  }
  : {
    questions: lignes.length, reussies: lignes.filter((l) => l.reussi).length,
    references: critere('references'), page_a_1_pres: critere('page'), document: critere('document'), refus_juste: critere('refus'),
    illisibles: lignes.filter((l) => l.illisible).length, erreurs: lignes.filter((l) => l.erreur).length,
    duree_p50_ms: centile(durees, 50), duree_p95_ms: centile(durees, 95),
    cout_moyen_usd: couts.length ? couts.reduce((s, v) => s + v, 0) / couts.length : null,
    cout_total_usd: couts.reduce((s, v) => s + v, 0),
  };

const rapport = {
  date: new Date().toISOString(), mode: DRY ? 'dry-run' : 'reel', source: SOURCE, modele: MODELE,
  jeu_version: jeu.version, attendus_valides_par_eric: questions.filter((q) => q.valide_par_eric).length, synthese, questions: lignes,
};

const md = [];
md.push(`# Banc « Demander à la notice » — ${rapport.date.slice(0, 10)}${DRY ? ' (dry-run : rien n\'a été appelé)' : ''}`);
md.push('');
md.push(`Source : ${SOURCE} · modèle : ${MODELE} · ${lignes.length} question(s) · attendus validés par Eric : ${rapport.attendus_valides_par_eric}/${lignes.length}`);
md.push('');
if (DRY) {
  md.push(`Estimation par question : ${usd(synthese.estimation_usd_par_question_cache_ecrit)} (cache écrit) à ${usd(synthese.estimation_usd_par_question_cache_lu)} (cache lu), `
    + `${usd(synthese.estimation_usd_total_pire_cas)} pour le jeu entier au pire. Sortie supposée : ${SORTIE_TYPIQUE_JETONS} jetons.`);
  md.push('');
  md.push('| Question | Docs (pages) | Jetons docs | Jetons reste | Réserve (crédits) | Estimation (cache écrit / lu) | Notes |');
  md.push('|---|---|---|---|---|---|---|');
  for (const l of lignes) {
    md.push(`| ${l.id} | ${(l.documents ?? []).map((d) => `${d.pages}p`).join(' + ') || '—'}${l.tronque ? ' (tronqué)' : ''} | ${l.jetonsDocuments ?? '—'} | ${l.jetonsReste ?? '—'} | ${l.creditsReserves ?? '—'} | ${usd(l.usdEstimeEcriture)} / ${usd(l.usdEstimeLecture)} | ${[l.erreur, ...l.notes].filter(Boolean).join(' ; ')} |`);
  }
} else {
  const c = (x) => `${x.reussis}/${x.sur}`;
  md.push(`**Réussies : ${synthese.reussies}/${synthese.questions}** · références ${c(synthese.references)} · page ±1 ${c(synthese.page_a_1_pres)} · document ${c(synthese.document)} · refus juste ${c(synthese.refus_juste)} · illisibles ${synthese.illisibles} · erreurs ${synthese.erreurs}`);
  md.push('');
  md.push(`Durée p50 ${synthese.duree_p50_ms ?? '—'} ms · p95 ${synthese.duree_p95_ms ?? '—'} ms · coût moyen ${usd(synthese.cout_moyen_usd)} par question · total ${usd(synthese.cout_total_usd)}`);
  md.push('');
  md.push('| Question | Réf. | Page ±1 | Doc | Refus | Durée | Coût | Notes |');
  md.push('|---|---|---|---|---|---|---|---|');
  for (const l of lignes) {
    md.push(`| ${l.reussi ? '' : '**ÉCHEC** '}${l.id}${l.valide_par_eric ? '' : ' *(attendu non validé)*'} | ${pastille(l.references ?? null)} | ${pastille(l.page ?? null)} | ${pastille(l.document ?? null)} | ${pastille(l.refus ?? null)} | ${l.dureeMs != null ? `${l.dureeMs} ms` : '—'} | ${usd(l.usd)} | ${[l.erreur, ...l.notes].filter(Boolean).join(' ; ')} |`);
  }
}
md.push('');
md.push('Notation : références = pièces `trouvee` dans la nomenclature (comparaison par cle()), page = citation à ±1 page, refus juste = rien_trouve conforme à l\'attendu (un faux refus compte comme échec).');

fs.mkdirSync(SORTIE, { recursive: true });
const d = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const horodatage = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}`;
const base = path.join(SORTIE, `banc-${horodatage}${DRY ? '-dry-run' : ''}`);
fs.writeFileSync(`${base}.json`, JSON.stringify(rapport, null, 2));
fs.writeFileSync(`${base}.md`, md.join('\n') + '\n');

console.log(md.join('\n'));
console.log(`\nRapports : ${path.relative(RACINE, base)}.json et .md`);
