// Règles du banc de recherche de l'outil Documents (module PUR, testé par banc-recherche.test.mjs).
// Le script banc-recherche.mjs fait les appels ; ici : le jeu de questions, la notation, le résumé et la requête.

import { GENRES } from '../../src/lib/documents/reponseRecherche.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COUCHES = ['commune', 'entreprise', 'dossier', 'personnel'];

/**
 * Le jeu de questions : celles du banc de la notice (reprises, jamais recopiées) puis celles propres à la recherche.
 * @param {{questions: Array<object>}} bancNotice contenu de scripts/ia/data/banc-notice.json
 * @param {{questions: Array<object>}} propres contenu de scripts/documents/data/banc-recherche.json
 * @returns {Array<{id: string, question: string, equipmentModelId: string|null, appareil: {marque: string, modele: string}|null, documentContient: string,
 *   page: number|null, absent: boolean, valide: boolean, origine: 'notice'|'recherche', note: string}>}
 */
function lireAppareil(q) {
  if (q.appareil == null) return null;
  if (q.equipment_model_id != null) throw new Error(`question ${q.id} : « appareil » et « equipment_model_id » sont exclusifs`);
  const marque = typeof q.appareil.marque === 'string' ? q.appareil.marque.trim() : '';
  const modele = typeof q.appareil.modele === 'string' ? q.appareil.modele.trim() : '';
  if (!marque || !modele) throw new Error(`question ${q.id} : « appareil » demande une marque et un modèle`);
  return { marque, modele };
}

export function questionsDuBanc(bancNotice, propres) {
  const lire = (origine) => (q) => ({
    id: String(q.id),
    question: String(q.question),
    equipmentModelId: q.equipment_model_id ?? null,
    appareil: lireAppareil(q),
    documentContient: String(q.attendu?.document_contient ?? ''),
    page: Number.isInteger(q.attendu?.page) ? q.attendu.page : null,
    absent: q.attendu?.absent === true,
    valide: q.valide_par_eric === true,
    origine,
    note: String(q.note ?? ''),
  });
  return [...(bancNotice?.questions ?? []).map(lire('notice')), ...(propres?.questions ?? []).map(lire('recherche'))];
}

/**
 * Note une question d'après les passages rendus, dans l'ordre de la recherche.
 * Page attendue : un passage du bon document dont les pages touchent la page attendue à une page près.
 * Sans page : le premier passage du bon document. Réponse absente du document, ou rien d'attendu : non notée.
 * @param {{page: number|null, documentContient: string, absent: boolean}} q
 * @param {Array<{titre?: string, page_debut?: number, page_fin?: number, provenance?: string}>} passages
 * @returns {{controle: 'page'|'document'|'aucun', trouve: boolean|null, rang: number|null, provenance: string|null}}
 */
export function noterQuestion(q, passages) {
  const morceau = String(q.documentContient ?? '').trim().toLowerCase();
  if (q.absent || (q.page == null && !morceau)) return { controle: 'aucun', trouve: null, rang: null, provenance: null };
  const bonDocument = (p) => !morceau || String(p.titre ?? '').toLowerCase().includes(morceau);
  const bonnePage = (p) => q.page == null
    || (Number(p.page_debut) - 1 <= q.page && q.page <= Number(p.page_fin ?? p.page_debut) + 1);
  const i = (passages ?? []).findIndex((p) => bonDocument(p) && bonnePage(p));
  return {
    controle: q.page == null ? 'document' : 'page',
    trouve: i >= 0,
    rang: i >= 0 ? i + 1 : null,
    provenance: i >= 0 ? (passages[i].provenance ?? null) : null,
  };
}

/**
 * @param {Array<{valide: boolean, note: {controle: string, trouve: boolean|null, rang: number|null}}>} lignes
 * @returns {{questions: number, controlees: number, trouvees: number, taux: number|null, mrr: number|null, nonValidees: number}}
 */
export function resumer(lignes) {
  const controlees = lignes.filter((l) => l.note.controle !== 'aucun');
  const trouvees = controlees.filter((l) => l.note.trouve === true);
  return {
    questions: lignes.length,
    controlees: controlees.length,
    trouvees: trouvees.length,
    taux: controlees.length ? trouvees.length / controlees.length : null,
    mrr: controlees.length ? controlees.reduce((s, l) => s + (l.note.rang ? 1 / l.note.rang : 0), 0) / controlees.length : null,
    nonValidees: lignes.filter((l) => !l.valide).length,
  };
}

const texte = (s) => `'${String(s).replace(/'/g, "''")}'`;
const identifiant = (nom, v) => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new Error(`identifiant invalide (${nom})`);
  return `'${v.toLowerCase()}'::uuid`;
};
/**
 * Résolution d'un appareil du jeu (marque + modèle saisis) : UNE requête de lecture bornée, le premier client de
 * l'organisation (ordre par id) qui a un appareil de cette marque et de ce modèle, comparés par `ref_cle_nom` des deux
 * côtés. Aucun identifiant de client n'entre dans le dépôt : il ne vit que le temps du banc.
 * @param {{orgId: string, marque: string, modele: string}} p
 * @returns {string}
 */
export function sqlAppareil(p) {
  const org = identifiant('orgId', p.orgId);
  if (typeof p.marque !== 'string' || !p.marque.trim() || typeof p.modele !== 'string' || !p.modele.trim()) {
    throw new Error('appareil invalide (marque et modèle)');
  }
  return `SELECT c.id FROM majordhome.clients c
JOIN majordhome.equipments e ON e.project_id = c.project_id
WHERE c.org_id = ${org}
  AND majordhome.ref_cle_nom(e.brand) = majordhome.ref_cle_nom(${texte(p.marque)})
  AND majordhome.ref_cle_nom(e.model) = majordhome.ref_cle_nom(${texte(p.modele)})
ORDER BY c.id
LIMIT 1`;
}

const nombre = (nom, v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`nombre invalide (${nom})`);
  return String(v);
};

/**
 * La requête de recherche, en UNE instruction (lecture seule) : l'utilisateur est posé dans la même transaction que
 * l'appel, et l'appel dépend de cette pose (p_org_id) pour que l'ordre d'évaluation ne soit pas laissé au planificateur.
 * `rag_rechercher` dérive les couches permises d'auth.uid() : le banc voit ce que verrait cette personne.
 * @param {{userId: string, orgId: string, modele: string, vecteur: number[]|null, requeteMots: string, nombre: number,
 *   equipmentModelId: string|null, clientId?: string|null, poidsCommune: number, seuil: number, couches?: string[], contenuEntier?: boolean}} p
 *   `contenuEntier` : le passage entier et l'emplacement du fichier (banc de réponses), au lieu d'un extrait
 * @returns {string}
 */
export function sqlRecherche(p) {
  identifiant('userId', p.userId); // contrôle seul : la valeur part dans les réglages JWT, pas en uuid
  const org = identifiant('orgId', p.orgId);
  const client = p.clientId == null ? 'NULL' : identifiant('clientId', p.clientId);
  const modele = p.equipmentModelId == null ? 'NULL' : identifiant('equipmentModelId', p.equipmentModelId);
  if (!Number.isInteger(p.nombre) || p.nombre < 1 || p.nombre > 20) throw new Error('nombre invalide (nombre de passages)');
  let vecteur = 'NULL';
  if (p.vecteur != null) {
    if (!Array.isArray(p.vecteur) || !p.vecteur.length || p.vecteur.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
      throw new Error('vecteur invalide');
    }
    vecteur = `'[${p.vecteur.join(',')}]'::public.vector`;
  }
  const couches = p.couches ?? ['commune'];
  if (!couches.length || couches.some((c) => !COUCHES.includes(c))) throw new Error('couche invalide');
  const sub = p.userId.toLowerCase();
  return `WITH qui AS (
  SELECT set_config('request.jwt.claims', ${texte(JSON.stringify({ sub, role: 'authenticated' }))}, true) AS a,
         set_config('request.jwt.claim.sub', ${texte(sub)}, true) AS b
)
SELECT r.passage_id, r.document_id, r.couche, r.titre, r.document_type, r.page_debut, r.page_fin, r.titre_section,
       ${p.contenuEntier === true ? 'r.contenu, r.bucket, r.storage_path, r.autorite, r.remplace_par_titre' : 'left(r.contenu, 200) AS extrait'}, r.similarite, r.score, r.provenance
FROM qui, LATERAL public.rag_rechercher(
  p_org_id := CASE WHEN qui.a IS NOT NULL AND qui.b IS NOT NULL THEN ${org} END,
  p_modele := ${texte(p.modele)},
  p_vecteur := ${vecteur},
  p_requete_mots := ${texte(p.requeteMots ?? '')},
  p_nombre := ${p.nombre},
  p_couches := ARRAY[${couches.map(texte).join(', ')}],
  p_client_id := ${client},
  p_equipment_model_id := ${modele},
  p_poids_commune := ${nombre('poidsCommune', p.poidsCommune)},
  p_seuil := ${nombre('seuil', p.seuil)},
  p_metiers := ${metiers(p.metiers)},
  p_metiers_favoris := ${metiers(p.metiersFavoris)}${genre(p.genre)}) r`;
}

/** Genre demandé (20261226_1) ; absent : le paramètre n'est pas envoyé. */
function genre(g) {
  if (g == null) return '';
  if (!GENRES.includes(g)) throw new Error('genre invalide');
  return `,\n  p_genre := ${texte(g)}`;
}

/** Liste de clés de métier (taxonomie de l'application) en tableau SQL ; vide ou absente : NULL. */
function metiers(liste) {
  if (liste == null || !liste.length) return 'NULL::text[]';
  if (!Array.isArray(liste) || liste.some((m) => typeof m !== 'string' || !/^[a-z][a-z0-9_]{1,40}$/.test(m))) throw new Error('métier invalide');
  return `ARRAY[${liste.map(texte).join(', ')}]::text[]`;
}

/**
 * Libellés des types d'équipement d'un client ou d'un modèle (rag_libelles_appareils), au nom d'un utilisateur : d'où
 * la recherche tire les métiers de l'appareil, comme l'edge.
 * @param {{ userId: string, orgId: string, clientId: string|null, equipmentModelId: string|null }} p
 */
export function sqlLibellesAppareils(p) {
  identifiant('userId', p.userId);
  const org = identifiant('orgId', p.orgId);
  const client = p.clientId == null ? 'NULL' : identifiant('clientId', p.clientId);
  const modele = p.equipmentModelId == null ? 'NULL' : identifiant('equipmentModelId', p.equipmentModelId);
  const sub = p.userId.toLowerCase();
  return `WITH qui AS (
  SELECT set_config('request.jwt.claims', ${texte(JSON.stringify({ sub, role: 'authenticated' }))}, true) AS a,
         set_config('request.jwt.claim.sub', ${texte(sub)}, true) AS b
)
SELECT public.rag_libelles_appareils(CASE WHEN qui.a IS NOT NULL AND qui.b IS NOT NULL THEN ${org} END, ${client}, ${modele}) AS libelles
FROM qui`;
}
