// Règles de l'échantillon d'enrichissement (module PUR, testé par banc-maillage.test.mjs) : taille, requêtes de
// LECTURE bornées (compte, tirage, détails de 200 passages au plus) et rendu Markdown pour la relecture à la main.
// Un passage « enrichi » = marqué dans majordhome.rag_passage_enrichis pour la génération active de son document, en
// couche commune (seule couche enrichie). Plan : 2026-12-05-etiquetage-documents-tranche-3-enrichissement-maillage.md
// (tâche 7).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TAILLE_DEFAUT = 50;
export const TAILLE_MAX = 200;
/** Au-delà, le tirage passe d'abord par TABLESAMPLE : jamais un tri au hasard de toute la table. */
export const SEUIL_TIRAGE = 5000;

/**
 * @param {string|undefined|null} brut valeur de --taille
 * @returns {number} entier de 1 à TAILLE_MAX
 */
export function lireTaille(brut) {
  if (brut == null) return TAILLE_DEFAUT;
  const n = Number(brut);
  if (!/^\d+$/.test(String(brut)) || !Number.isInteger(n) || n < 1 || n > TAILLE_MAX) {
    throw new Error(`--taille doit être un entier de 1 à ${TAILLE_MAX}`);
  }
  return n;
}

const ENRICHIS = `FROM majordhome.rag_passage_enrichis e
JOIN majordhome.rag_documents d ON d.id = e.document_id AND e.generation = d.generation_active
WHERE d.couche = 'commune'`;

/** Nombre de passages enrichis (une ligne rendue). */
export function sqlCompte() {
  return `SELECT count(*)::int AS n ${ENRICHIS}`;
}

/**
 * Tirage au hasard de `taille` passages enrichis. Petit volume : tri au hasard ; au-delà de SEUIL_TIRAGE, un tirage
 * BERNOULLI d'environ quatre fois la taille d'abord, puis le tri au hasard de ce seul tirage.
 * @param {{ taille: number, total: number }} p
 * @returns {string}
 */
export function sqlTirage({ taille, total }) {
  lireTaille(String(taille));
  const n = Number.isInteger(total) && total > 0 ? total : 0;
  const echantillon = n > SEUIL_TIRAGE
    ? ` TABLESAMPLE BERNOULLI (${Math.min(100, Math.max(0.01, Math.round((taille * 4 * 100 * 100) / n) / 100))})`
    : '';
  return `SELECT e.passage_id
FROM majordhome.rag_passage_enrichis e${echantillon}
JOIN majordhome.rag_documents d ON d.id = e.document_id AND e.generation = d.generation_active
WHERE d.couche = 'commune'
ORDER BY random()
LIMIT ${taille}`;
}

/**
 * Détails des passages tirés : texte, document, cibles posées et à valider, concepts, références, questions types.
 * Rend null sans identifiant (rien à lire).
 * @param {string[]} ids
 * @returns {string|null}
 */
export function sqlDetails(ids) {
  const liste = Array.isArray(ids) ? ids : [];
  if (liste.length > TAILLE_MAX) throw new Error(`détails : ${TAILLE_MAX} passages au plus`);
  if (liste.some((x) => typeof x !== 'string' || !UUID.test(x))) throw new Error('identifiant invalide (passage)');
  if (!liste.length) return null;
  return `SELECT p.id AS passage_id, d.titre, d.document_type, p.page_debut, p.page_fin, p.titre_section, p.contenu,
  COALESCE((SELECT json_agg(json_build_object('nature', c.nature, 'cible', c.cible, 'statut', c.statut, 'origine', c.origine,
      'confiance', c.confiance, 'raison', c.raison) ORDER BY c.statut, c.nature, c.cible)
    FROM majordhome.rag_passage_cibles c
    WHERE c.passage_id = p.id AND c.generation = p.generation AND c.statut IN ('posee', 'a_valider')), '[]'::json) AS cibles,
  COALESCE((SELECT json_agg(json_build_object('cle', k.concept, 'libelle', rc.libelle) ORDER BY k.concept)
    FROM majordhome.rag_passage_concepts k LEFT JOIN majordhome.ref_concepts rc ON rc.cle = k.concept
    WHERE k.passage_id = p.id AND k.generation = p.generation), '[]'::json) AS concepts,
  COALESCE((SELECT json_agg(r.texte ORDER BY r.texte)
    FROM majordhome.rag_passage_references r
    WHERE r.passage_id = p.id AND r.generation = p.generation), '[]'::json) AS "references",
  COALESCE((SELECT json_agg(q.texte ORDER BY q.ordre)
    FROM majordhome.rag_passage_questions q
    WHERE q.passage_id = p.id AND q.generation = p.generation), '[]'::json) AS questions
FROM majordhome.rag_passages p
JOIN majordhome.rag_documents d ON d.id = p.document_id AND p.generation = d.generation_active
WHERE p.id = ANY (ARRAY[${liste.map((x) => `'${x.toLowerCase()}'::uuid`).join(', ')}]::uuid[]) AND d.couche = 'commune'
ORDER BY d.titre, p.ordre
LIMIT ${TAILLE_MAX}`;
}

const pages = (a, b) => (a == null ? '' : b != null && b !== a ? `p. ${a}-${b}` : `p. ${a}`);
const listeCibles = (cibles, statut) => {
  const xs = (Array.isArray(cibles) ? cibles : []).filter((c) => c.statut === statut);
  if (!xs.length) return 'aucune';
  return xs.map((c) => {
    const details = [c.origine, c.confiance].filter(Boolean).join(', ');
    const raison = c.raison ? ` ; ${c.raison}` : '';
    return `${c.nature} \`${c.cible}\`${details || raison ? ` (${details}${raison})` : ''}`;
  }).join(', ');
};

/**
 * Rendu Markdown de l'échantillon : un bloc par passage, le texte cité tel quel, puis ce que l'enrichissement a posé.
 * @param {{ horodatage: string, taille: number, total: number, lignes: Array<Record<string, any>> }} p
 * @returns {string}
 */
export function rendreEchantillon({ horodatage, taille, total, lignes }) {
  const liste = Array.isArray(lignes) ? lignes : [];
  const sortie = [
    `# Échantillon d'enrichissement — ${horodatage}`,
    '',
    `${liste.length} passages tirés sur ${total} passages enrichis (${taille} demandés), couche commune, génération active.`,
    'À relire à la main : chaque cible, concept, référence et question doit se lire dans le texte du passage.',
    '',
  ];
  liste.forEach((l, i) => {
    const entete = [l.titre ?? 'Document', pages(l.page_debut, l.page_fin), l.titre_section].filter(Boolean).join(' · ');
    const concepts = (Array.isArray(l.concepts) ? l.concepts : [])
      .map((c) => `\`${c.cle}\`${c.libelle ? ` (${c.libelle})` : ''}`).join(', ') || 'aucun';
    const refs = (Array.isArray(l.references) ? l.references : []).join(', ') || 'aucune';
    const questions = Array.isArray(l.questions) ? l.questions : [];
    sortie.push(
      `## ${i + 1}. ${entete}`,
      '',
      `Passage \`${l.passage_id}\` · type ${l.document_type ?? 'inconnu'}`,
      '',
      ...String(l.contenu ?? '').split(/\r?\n/).map((x) => `> ${x}`),
      '',
      `- Posées : ${listeCibles(l.cibles, 'posee')}`,
      `- À valider : ${listeCibles(l.cibles, 'a_valider')}`,
      `- Concepts : ${concepts}`,
      `- Références : ${refs}`,
      questions.length ? '- Questions types :' : '- Questions types : aucune',
      ...questions.map((q) => `  - ${q}`),
      '',
    );
  });
  return sortie.join('\n');
}
