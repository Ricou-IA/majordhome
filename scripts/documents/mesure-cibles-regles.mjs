// Règles de mesure-cibles-parc.mjs (module PUR, testé par mesure-cibles-regles.test.mjs) : la requête qui résout
// chaque couple marque / modèle du parc et compte ses documents AVEC la vraie fonction de recherche.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const texte = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * Pour chaque couple, UN appareil représentatif choisi dans la base (client à un seul appareil de préférence, puis
 * identifiant le plus petit). La référence est résolue comme `majordhome.rag_documents_par_cibles` le fait (fiche modèle
 * d'abord, sinon le texte), et le nombre de documents est celui de cette fonction, appelée côté base : aucun identifiant
 * de client ne sort de la requête (colonnes rendues : n, ref, documents, isole).
 * `isole` faux : le client a d'autres appareils, que la fonction évalue aussi — le nombre est alors un majorant.
 * @param {{orgId: string, couples: Array<{marque: string, modele: string}>}} p
 * @returns {string}
 */
export function sqlCouples(p) {
  if (typeof p.orgId !== 'string' || !UUID.test(p.orgId)) throw new Error('identifiant invalide (orgId)');
  if (!Array.isArray(p.couples) || !p.couples.length) throw new Error('aucun couple');
  const org = `'${p.orgId.toLowerCase()}'::uuid`;
  const valeurs = p.couples.map((c, n) => `(${n}, ${texte(c.marque)}, ${texte(c.modele)})`).join(', ');
  return `WITH v(n, marque, modele) AS (VALUES ${valeurs}),
rep AS (
  SELECT v.n, x.client_id, x.ref, x.isole
  FROM v LEFT JOIN LATERAL (
    SELECT c.id AS client_id,
           COALESCE(fm.ref_modele, majordhome.ref_modele_de_texte(e.brand, e.model)) AS ref,
           NOT EXISTS (SELECT 1 FROM majordhome.equipments e2 WHERE e2.project_id = c.project_id AND e2.id <> e.id) AS isole
    FROM majordhome.clients c
    JOIN majordhome.equipments e ON e.project_id = c.project_id
    LEFT JOIN majordhome.equipment_models fm ON fm.id = e.equipment_model_id AND fm.org_id = ${org}
    WHERE c.org_id = ${org}
      AND majordhome.ref_cle_nom(e.brand) = majordhome.ref_cle_nom(v.marque)
      AND majordhome.ref_cle_nom(e.model) = majordhome.ref_cle_nom(v.modele)
    ORDER BY 3 DESC, c.id, e.id
    LIMIT 1
  ) x ON true
)
SELECT rep.n, rep.ref, rep.isole,
       CASE WHEN rep.client_id IS NULL THEN NULL
            ELSE cardinality(majordhome.rag_documents_par_cibles(${org}, rep.client_id, NULL, ARRAY['posee'])) END AS documents
FROM rep ORDER BY rep.n`;
}

/** Limite de lignes de la requête des documents de marque seule (une ligne par marque et par type). */
export const LIGNES_MARQUE_SEULE_MAX = 500;

/**
 * Documents communs dont le niveau le plus précis est la marque seule (niveau 3 de `majordhome.rag_cible_niveau`, sur
 * toutes leurs cibles non rejetées, comme `rag_documents_cibles_par_appareil`), comptés par marque et par type de
 * document. Une notice ou une vue éclatée listée ici est un document dont le modèle manque à la référence : elle ne
 * répond à aucun appareil par sa marque, il faut un alias ou un modèle de plus dans la référence. Agrégats seulement
 * (marque, type, nombres) : aucun identifiant de document ni de client n'en sort. `posees` = documents dont la marque est
 * posée (les autres ne l'ont qu'à valider).
 * @param {{marque?: string|null}} [p] marque saisie (comparée à la clé de marque de la référence, espaces → _)
 * @returns {string}
 */
export function sqlMarqueSeule(p = {}) {
  const marque = p.marque == null ? null : String(p.marque);
  if (marque !== null && !marque.trim()) throw new Error('marque vide');
  const filtre = marque === null ? '' : `\n  AND m.cible = replace(majordhome.ref_cle_nom(${texte(marque)}), ' ', '_')`;
  return `WITH niv AS (
  SELECT c.document_id, min(majordhome.rag_cible_niveau(c.nature)) AS niveau
  FROM majordhome.rag_document_cibles c
  JOIN majordhome.rag_documents d ON d.id = c.document_id AND d.couche = 'commune'
  WHERE c.statut <> 'rejetee'
  GROUP BY c.document_id
)
SELECT m.cible AS marque, d.document_type AS type,
       count(DISTINCT d.id)::int AS documents,
       (count(DISTINCT d.id) FILTER (WHERE m.statut = 'posee'))::int AS posees
FROM niv
JOIN majordhome.rag_documents d ON d.id = niv.document_id
JOIN majordhome.rag_document_cibles m ON m.document_id = d.id AND m.nature = 'marque' AND m.statut <> 'rejetee'
WHERE niv.niveau = 3${filtre}
GROUP BY m.cible, d.document_type
ORDER BY m.cible, d.document_type
LIMIT ${LIGNES_MARQUE_SEULE_MAX}`;
}

/**
 * Lignes de rapport des documents de marque seule : une ligne par marque, les types et leurs nombres, et l'alerte quand
 * une notice ou une vue éclatée y figure (elles ne répondent jamais par la marque : 20261209_1).
 * @param {Array<{marque: string, type: string, documents: number, posees: number}>} lignes
 * @returns {{ marques: Array<{marque: string, documents: number, types: string, aRevoir: number}>, aRevoir: number }}
 */
export function resumeMarqueSeule(lignes) {
  const TYPES_PROPRES_A_UN_MODELE = new Set(['notice', 'vue_eclatee']);
  const parMarque = new Map();
  for (const l of Array.isArray(lignes) ? lignes : []) {
    const m = parMarque.get(l.marque) ?? { marque: l.marque, documents: 0, types: [], aRevoir: 0 };
    const n = Number(l.documents ?? 0);
    m.documents += n;
    m.types.push(`${l.type} ${n}`);
    if (TYPES_PROPRES_A_UN_MODELE.has(l.type)) m.aRevoir += n;
    parMarque.set(l.marque, m);
  }
  const marques = [...parMarque.values()].map((m) => ({ ...m, types: m.types.join(', ') }));
  return { marques, aRevoir: marques.reduce((s, m) => s + m.aRevoir, 0) };
}
