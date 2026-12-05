// Règles du banc du maillage (module PUR, testé par banc-maillage.test.mjs). Le script banc-maillage.mjs fait les
// appels ; ici : le jeu de questions, le rappel documentaire, la mesure de ce que le maillage ajoute à la consigne, les
// requêtes envoyées à la base et l'enveloppe qui les joue en LECTURE SEULE sous l'identité d'un membre.
// Spec : docs/superpowers/specs/2026-12-05-enrichissement-passages-maillage-design.md § 5.6.
// Plan : docs/superpowers/plans/2026-12-05-etiquetage-documents-tranche-3-enrichissement-maillage.md (tâche 7).

import { PASSAGES_MAX, construireConsigneQuestion } from '../../src/lib/documents/reponseQuestion.js';
import { coutUsd } from '../../src/lib/ia/credits.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_QUESTION = /^[a-z0-9][a-z0-9-]*$/;
const CLE = /^[a-z0-9_]+$/;

/** Couches cherchées par l'edge documents-repondre (COUCHES de son index.ts). */
export const COUCHES_EDGE = Object.freeze(['commune', 'entreprise', 'dossier']);
/** Estimation LARGE du nombre de jetons d'une consigne : la règle de creditsMaxQuestion (3 caractères par jeton). */
export const CARACTERES_PAR_JETON = 3;

/**
 * Le jeu du banc du maillage. Chaque question porte un appareil (marque + modèle saisis, résolu à l'exécution en un
 * client de l'organisation, jamais stocké) et ses documents attendus (morceaux de titre ; vide = non notée).
 * @param {{ questions?: unknown }} jeu contenu de scripts/documents/data/banc-maillage.json
 * @returns {Array<{ id: string, question: string, appareil: { marque: string, modele: string }, documentsAttendus: string[], valide: boolean, note: string }>}
 */
export function lireJeuMaillage(jeu) {
  const brutes = Array.isArray(jeu?.questions) ? jeu.questions : [];
  if (!brutes.length) throw new Error('jeu du maillage : aucune question');
  const vus = new Set();
  return brutes.map((q, i) => {
    const id = typeof q?.id === 'string' ? q.id : '';
    if (!ID_QUESTION.test(id)) throw new Error(`question ${i + 1} : identifiant invalide (${id || 'vide'})`);
    if (vus.has(id)) throw new Error(`question ${id} : identifiant présent deux fois`);
    vus.add(id);
    const question = typeof q.question === 'string' ? q.question.trim() : '';
    if (!question) throw new Error(`question ${id} : question vide`);
    if ('client_id' in q || 'clientId' in q) throw new Error(`question ${id} : un client ne se stocke pas dans le jeu`);
    const marque = typeof q.appareil?.marque === 'string' ? q.appareil.marque.trim() : '';
    const modele = typeof q.appareil?.modele === 'string' ? q.appareil.modele.trim() : '';
    if (!marque || !modele) throw new Error(`question ${id} : « appareil » demande une marque et un modèle`);
    const attendus = q.documents_attendus;
    if (!Array.isArray(attendus) || attendus.some((x) => typeof x !== 'string' || !x.trim())) {
      throw new Error(`question ${id} : documents_attendus doit être une liste de morceaux de titre non vides`);
    }
    return {
      id, question, appareil: { marque, modele }, documentsAttendus: attendus.map((x) => x.trim()),
      valide: q.valide_par_eric === true, note: String(q.note ?? ''),
    };
  });
}

/**
 * Rappel documentaire : documents attendus présents dans les passages ÷ documents attendus. Un attendu est présent si
 * un passage a un titre qui contient ce morceau (sans casse). Sans attendu : non noté (rappel null).
 * @param {string[]} attendus
 * @param {Array<{ titre?: string|null }>} lignes
 * @returns {{ attendus: number, presents: number, manquants: string[], rappel: number|null }}
 */
export function rappelDocumentaire(attendus, lignes) {
  const liste = Array.isArray(attendus) ? attendus : [];
  const titres = (Array.isArray(lignes) ? lignes : []).map((l) => String(l?.titre ?? '').toLowerCase()).filter(Boolean);
  const manquants = liste.filter((a) => !titres.some((t) => t.includes(String(a).toLowerCase())));
  const presents = liste.length - manquants.length;
  return { attendus: liste.length, presents, manquants, rappel: liste.length ? presents / liste.length : null };
}

/**
 * Passages trouvés tels que l'edge les garde : triés par score décroissant, PASSAGES_MAX au plus.
 * @template {{ score?: number|null }} L
 * @param {L[]} lignes
 * @returns {L[]}
 */
export function trouvesCommeLEdge(lignes) {
  return [...(Array.isArray(lignes) ? lignes : [])].sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0)).slice(0, PASSAGES_MAX);
}

/**
 * Passages donnés à construireConsigneQuestion, construits comme dans documents-repondre. Écart assumé : les appareils
 * de chaque document (rag_documents_appareils) ne sont pas lus ; c'est le même écart avec et sans maillage.
 * @param {Array<Record<string, any>>} lignes
 */
export function passagesPourConsigne(lignes) {
  return (Array.isArray(lignes) ? lignes : []).map((l, i) => ({
    rang: i + 1, passageId: l.passage_id, documentId: l.document_id, titre: l.titre ?? 'Document',
    typeDocument: l.document_type ?? null, pageDebut: l.page_debut ?? null, pageFin: l.page_fin ?? null,
    section: l.titre_section ?? null, contenu: l.contenu, bucket: l.bucket ?? null, chemin: l.storage_path ?? null, appareils: [],
  }));
}

/**
 * Longueur de la consigne envoyée au modèle (consigne système + blocs), sans fiche de client.
 * @param {string} question
 * @param {Array<Record<string, any>>} lignes
 * @returns {number}
 */
export function caracteresConsigne(question, lignes) {
  const { system, blocs } = construireConsigneQuestion({ question, passages: passagesPourConsigne(lignes), contexte: '' });
  return system.length + blocs.reduce((n, b) => n + b.text.length, 0);
}

/**
 * Ce que le maillage ajoute à une question : passages de provenance « maillage » dans la liste fusionnée, et
 * différence de longueur de la consigne entre la liste sans maillage et la liste avec (élargissement compris quand le
 * script le passe). Jetons : estimation large (CARACTERES_PAR_JETON). Coût : tarif d'entrée du modèle, null s'il est
 * inconnu (jamais 0 à la place).
 * @param {{ question: string, sans: Array<Record<string, any>>, avec: Array<Record<string, any>>, modele: string }} p
 * @returns {{ passagesAjoutes: number, caracteresAjoutes: number, jetonsAjoutes: number, coutUsdAjoute: number|null }}
 */
export function coutDuMaillage({ question, sans, avec, modele }) {
  const passagesAjoutes = (Array.isArray(avec) ? avec : []).filter((l) => l?.provenance === 'maillage').length;
  const caracteresAjoutes = Math.max(0, caracteresConsigne(question, avec) - caracteresConsigne(question, sans));
  const jetonsAjoutes = Math.ceil(caracteresAjoutes / CARACTERES_PAR_JETON);
  const cout = coutUsd(modele, { input_tokens: jetonsAjoutes, output_tokens: 0 });
  return { passagesAjoutes, caracteresAjoutes, jetonsAjoutes, coutUsdAjoute: cout == null ? null : (jetonsAjoutes ? cout : 0) };
}

const moyenne = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/**
 * Résumé du banc : rappel moyen sans et avec maillage sur les questions notées (au moins un attendu), coût moyen et
 * maximal sur toutes les questions sans erreur.
 * @param {Array<{ rappelSans: { rappel: number|null }, rappelAvec: { rappel: number|null }, cout: { passagesAjoutes: number, caracteresAjoutes: number, jetonsAjoutes: number, coutUsdAjoute: number|null } }>} lignes
 */
export function resumerMaillage(lignes) {
  const liste = Array.isArray(lignes) ? lignes : [];
  const notees = liste.filter((l) => l.rappelSans?.rappel != null && l.rappelAvec?.rappel != null);
  const couts = liste.map((l) => l.cout);
  const caracteres = couts.map((c) => c.caracteresAjoutes);
  const moyCar = moyenne(caracteres);
  const usd = couts.map((c) => c.coutUsdAjoute);
  return {
    questions: liste.length,
    notees: notees.length,
    rappelSans: moyenne(notees.map((l) => l.rappelSans.rappel)),
    rappelAvec: moyenne(notees.map((l) => l.rappelAvec.rappel)),
    avecMaillage: couts.filter((c) => c.passagesAjoutes > 0).length,
    passagesAjoutesMoyen: moyenne(couts.map((c) => c.passagesAjoutes)),
    caracteresAjoutesMoyen: moyCar == null ? null : Math.round(moyCar),
    caracteresAjoutesMax: caracteres.length ? Math.max(...caracteres) : null,
    jetonsAjoutesMoyen: moyCar == null ? null : Math.round(moyCar / CARACTERES_PAR_JETON),
    coutUsdAjouteMoyen: usd.length && usd.every((x) => x != null) ? moyenne(usd) : null,
  };
}

// ---------------------------------------------------------------------------------------------------- requêtes
const texte = (s) => `'${String(s).replace(/'/g, "''")}'`;
const identifiant = (nom, v) => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new Error(`identifiant invalide (${nom})`);
  return `'${v.toLowerCase()}'::uuid`;
};
const idOuNull = (nom, v) => (v == null ? 'NULL' : identifiant(nom, v));
const entier = (nom, v) => {
  if (!Number.isInteger(v) || v < 1 || v > 100) throw new Error(`entier invalide (${nom})`);
  return String(v);
};
const vecteurSql = (v) => {
  if (v == null) return 'NULL';
  if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error('vecteur invalide');
  return `'[${v.join(',')}]'::public.vector`;
};
const cles = (nom, xs) => {
  const liste = Array.isArray(xs) ? xs : [];
  if (liste.some((x) => typeof x !== 'string' || !CLE.test(x))) throw new Error(`clé invalide (${nom})`);
  return `ARRAY[${liste.map(texte).join(', ')}]::text[]`;
};
const uuids = (nom, xs) => `ARRAY[${(Array.isArray(xs) ? xs : []).map((x) => identifiant(nom, x)).join(', ')}]::uuid[]`;

/**
 * Enveloppe d'une requête : la transaction passe d'abord en LECTURE SEULE (elle ne peut plus redevenir inscriptible)
 * avec un délai ; puis, si `userId` est donné, l'identité du membre (jeton simulé, comme le banc de recherche) et le
 * rôle `authenticated` (la RLS décide, comme au jeton de l'edge) ; puis la requête. L'API de management joue l'envoi
 * en UNE transaction et rend les lignes de la dernière instruction. La requête est une seule lecture (SELECT / WITH).
 * @param {string} requete
 * @param {{ userId?: string }} [p]
 * @returns {string}
 */
export function enLectureSeule(requete, p = {}) {
  const r = String(requete ?? '').trim();
  if (!/^(SELECT|WITH)\b/i.test(r) || /;\s*\S/.test(r) || /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|CREATE)\b/i.test(r)) {
    throw new Error('requête refusée : une seule lecture (SELECT / WITH)');
  }
  const instructions = ["SELECT set_config('transaction_read_only', 'on', true), set_config('statement_timeout', '15000', true)"];
  if (p.userId != null) {
    identifiant('userId', p.userId);
    const sub = p.userId.toLowerCase();
    instructions.push(`SELECT set_config('request.jwt.claims', ${texte(JSON.stringify({ sub, role: 'authenticated' }))}, true), `
      + `set_config('request.jwt.claim.sub', ${texte(sub)}, true)`);
    instructions.push('SET LOCAL ROLE authenticated');
  }
  instructions.push(r);
  return instructions.join(';\n');
}

/**
 * Accroches des appareils d'un client (rag_accroches_appareils), comme l'edge.
 * @param {{ orgId: string, clientId?: string|null, equipmentModelId?: string|null }} p
 */
export function sqlAccroches(p) {
  return `SELECT public.rag_accroches_appareils(p_org_id := ${identifiant('orgId', p.orgId)}, `
    + `p_client_id := ${idOuNull('clientId', p.clientId)}, p_equipment_model_id := ${idOuNull('equipmentModelId', p.equipmentModelId)}) AS accroches`;
}

/**
 * Passages maillés (rag_passages_mailles), mêmes paramètres que l'edge.
 * @param {{ orgId: string, alarmes: string[], concepts: string[], documentIds: string[], vecteur: number[]|null, modele: string, parAlarme: number, total: number }} p
 */
export function sqlPassagesMailles(p) {
  return `SELECT * FROM public.rag_passages_mailles(p_org_id := ${identifiant('orgId', p.orgId)}, `
    + `p_alarmes := ${cles('alarmes', p.alarmes)}, p_concepts := ${cles('concepts', p.concepts)}, `
    + `p_document_ids := ${uuids('documentIds', p.documentIds)}, p_vecteur := ${vecteurSql(p.vecteur)}, `
    + `p_modele := ${texte(p.modele)}, p_par_alarme := ${entier('parAlarme', p.parAlarme)}, p_total := ${entier('total', p.total)})`;
}

/**
 * Documents courts lus en entier (rag_passages_des_documents), comme l'élargissement de l'edge.
 * @param {{ documentIds: string[], passagesMax: number }} p
 */
export function sqlPassagesDesDocuments(p) {
  return `SELECT * FROM public.rag_passages_des_documents(${uuids('documentIds', p.documentIds)}, ${entier('passagesMax', p.passagesMax)})`;
}
