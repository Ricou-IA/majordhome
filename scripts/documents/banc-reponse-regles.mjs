// Règles du banc de réponses de la question à la documentation (module PUR, testé par banc-reponse.test.mjs).
// Le script banc-reponse.mjs fait les appels ; ici : les passages donnés au modèle, la notation, le résumé et la
// requête des appareils. Le jeu de questions et la requête de recherche restent ceux de banc-recherche-regles.mjs.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Les passages donnés au modèle, dans la forme de l'edge documents-repondre : l'ordre de la recherche est gardé
 * (rang 1 = premier passage rendu), chaque passage porte les appareils que sert son document.
 * @param {Array<{passage_id: string, document_id: string, titre?: string|null, document_type?: string|null,
 *   page_debut?: number|null, page_fin?: number|null, titre_section?: string|null, contenu?: string|null,
 *   bucket?: string|null, storage_path?: string|null, autorite?: number|null, remplace_par_titre?: string|null}>} lignes lignes de rag_rechercher
 * @param {Array<{document_id: string, appareil: string}>} liens lignes de rag_documents_appareils
 * @param {number} max nombre de passages gardés
 * @param {string|null} [enPremier] appareil nommé en premier quand la question est bornée à un modèle
 * @returns {Array<import('../../src/lib/documents/reponseQuestion.js').Passage>}
 */
export function passagesDepuisLignes(lignes, liens, max, enPremier = null) {
  /** @type {Map<string, string[]>} */
  const parDocument = new Map();
  for (const l of liens ?? []) {
    if (!l?.document_id || !l.appareil) continue;
    if (!parDocument.has(l.document_id)) parDocument.set(l.document_id, []);
    const noms = parDocument.get(l.document_id);
    if (!noms.includes(l.appareil)) noms.push(l.appareil);
  }
  const appareilsDe = (documentId) => {
    const noms = parDocument.get(documentId) ?? [];
    return enPremier && noms.includes(enPremier) ? [enPremier, ...noms.filter((n) => n !== enPremier)] : noms;
  };
  return (lignes ?? []).slice(0, Math.max(0, max)).map((l, i) => ({
    rang: i + 1, passageId: l.passage_id, documentId: l.document_id, titre: l.titre ?? 'Document',
    typeDocument: l.document_type ?? null, pageDebut: l.page_debut ?? null, pageFin: l.page_fin ?? null,
    section: l.titre_section ?? null, contenu: l.contenu ?? '', bucket: l.bucket ?? null, chemin: l.storage_path ?? null,
    appareils: appareilsDe(l.document_id), autorite: l.autorite ?? null, remplacePar: l.remplace_par_titre ?? null,
  }));
}

/**
 * Note une réponse d'après les passages que le modèle a CITÉS (et non ceux que la recherche a rendus).
 * Page attendue : un passage cité du bon document dont les pages touchent la page attendue à une page près.
 * Question sans réponse dans la documentation : seul le refus est noté. `null` = critère sans objet.
 * @param {{documentContient: string, page: number|null, absent: boolean}} q
 * @param {{passages: Array<{rang: number, titre?: string, pageDebut?: number|null, pageFin?: number|null}>,
 *   verif: {ok: boolean, rienTrouve?: boolean, citations?: number[], sansSource?: boolean}}} r
 * @returns {{pageCitee: boolean|null, documentCite: boolean|null, refusJuste: boolean|null, sansSource: boolean, illisible: boolean}}
 */
export function noterReponse(q, { passages, verif }) {
  const lisible = verif?.ok === true;
  const base = { sansSource: lisible && verif.sansSource === true, illisible: !lisible };
  if (q.absent) return { pageCitee: null, documentCite: null, refusJuste: lisible && verif.rienTrouve === true, ...base };

  const morceau = String(q.documentContient ?? '').trim().toLowerCase();
  const numeros = lisible && Array.isArray(verif.citations) ? verif.citations : [];
  const cites = (passages ?? []).filter((p) => numeros.includes(p.rang));
  const bonDocument = (p) => !morceau || String(p.titre ?? '').toLowerCase().includes(morceau);
  const bonnePage = (p) => Number(p.pageDebut) - 1 <= q.page && q.page <= Number(p.pageFin ?? p.pageDebut) + 1;
  return {
    pageCitee: q.page == null ? null : cites.some((p) => bonDocument(p) && bonnePage(p)),
    documentCite: morceau ? cites.some(bonDocument) : null,
    refusJuste: null,
    ...base,
  };
}

/**
 * @param {Array<{valide: boolean, note: ReturnType<typeof noterReponse>|null, coutUsd?: number|null, dureeMs?: number}>} lignes
 *   `note` nulle = question en erreur (recherche ou appel impossible)
 */
export function resumerReponses(lignes) {
  const liste = lignes ?? [];
  const notees = liste.filter((l) => l.note);
  const compte = (critere, valeur) => notees.filter((l) => (valeur === undefined ? l.note[critere] !== null : l.note[critere] === valeur)).length;
  const couts = liste.map((l) => l.coutUsd).filter((c) => typeof c === 'number' && Number.isFinite(c));
  const durees = notees.map((l) => Number(l.dureeMs) || 0).sort((a, b) => a - b);
  return {
    total: liste.length,
    pagesAttendues: compte('pageCitee'), pageCitee: compte('pageCitee', true),
    documentsAttendus: compte('documentCite'), documentCite: compte('documentCite', true),
    refusAttendus: compte('refusJuste'), refusJustes: compte('refusJuste', true),
    sansSource: compte('sansSource', true), illisibles: compte('illisible', true),
    erreurs: liste.length - notees.length,
    nonValidees: liste.filter((l) => !l.valide).length,
    coutMoyenUsd: couts.length ? couts.reduce((s, c) => s + c, 0) / couts.length : 0,
    coutMaxUsd: couts.length ? Math.max(...couts) : 0,
    dureeP50Ms: durees.length ? durees[Math.min(durees.length - 1, Math.floor(0.5 * durees.length))] : 0,
  };
}

const identifiant = (nom, v) => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new Error(`identifiant invalide (${nom})`);
  return `'${v.toLowerCase()}'::uuid`;
};

/**
 * Les appareils que servent des documents, en UNE instruction de lecture (même fonction que l'edge).
 * @param {{orgId: string, documentIds: string[]}} p
 * @returns {string}
 */
export function sqlAppareils(p) {
  const org = identifiant('orgId', p.orgId);
  if (!Array.isArray(p.documentIds) || !p.documentIds.length) throw new Error('aucun document');
  const ids = p.documentIds.map((id) => identifiant('documentIds', id));
  return `SELECT a.document_id, a.appareil
FROM public.rag_documents_appareils(p_org_id := ${org}, p_document_ids := ARRAY[${ids.join(', ')}], p_client_id := NULL) a`;
}

/**
 * Le nom d'un modèle tel que l'edge le compose (marque puis modèle), en UNE instruction de lecture.
 * @param {{orgId: string, equipmentModelId: string}} p
 * @returns {string}
 */
export function sqlNomDuModele(p) {
  return `SELECT brand, name, model_name FROM majordhome.equipment_models
WHERE id = ${identifiant('equipmentModelId', p.equipmentModelId)} AND org_id = ${identifiant('orgId', p.orgId)}`;
}
