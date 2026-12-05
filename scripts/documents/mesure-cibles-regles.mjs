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
