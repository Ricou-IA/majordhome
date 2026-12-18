// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/reponseRecherche.js — ne pas éditer.
// src/lib/documents/reponseRecherche.js — paramètres et forme de la réponse de la recherche dans les documents
// (module PUR, copié pour Deno). L'edge documents-rechercher ne valide ni ne met en forme rien elle-même.
import { COUCHES, RECHERCHE } from './reglages.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const QUESTION_MAX = 500;
export const NOMBRE_MAX = 20;
export const EXTRAIT_MAX = 600;
/** Genres de documents auxquels une question peut se limiter (p_genre de rag_rechercher) ; absent = tous. */
export const GENRES = Object.freeze(['regles', 'notices']);
const COUCHES_PAR_DEFAUT = ['commune', 'entreprise', 'dossier'];

/** Codes de refus ↔ messages (l'edge rend le code, l'écran ou l'assistant lit le message). */
export const CODES_RECHERCHE = Object.freeze({
  question_requise: 'Écrivez une question.',
  question_trop_longue: `La question dépasse ${QUESTION_MAX} caractères.`,
  couches_invalides: 'Les couches demandées ne sont pas reconnues.',
  nombre_invalide: `Le nombre de résultats doit être compris entre 1 et ${NOMBRE_MAX}.`,
  identifiant_invalide: 'Un identifiant de la demande n’est pas valide.',
  genre_invalide: 'Ce choix de documents n’est pas reconnu.',
  non_autorise: 'Vous n’avez pas accès à ces documents.',
  donnee_client: 'Décrivez ce que vous cherchez, sans nommer le client.',
  module_ferme: 'La recherche dans les documents n’est pas ouverte pour votre entreprise.',
  recherche_indisponible: 'La recherche dans les documents est indisponible pour le moment.',
});

/**
 * Genre demandé. Il ne va qu'avec une question générale : sur un client ou un modèle, la recherche réunit déjà ses
 * documents et la bibliothèque de son métier.
 * @param {Record<string, unknown>} c
 * @returns {{ ok: true, valeur: string|null } | { ok: false }}
 */
export function validerGenre(c) {
  if (c.genre === undefined || c.genre === null) return { ok: true, valeur: null };
  if (!GENRES.includes(/** @type {string} */ (c.genre)) || c.client_id || c.equipment_model_id) return { ok: false };
  return { ok: true, valeur: /** @type {string} */ (c.genre) };
}

/**
 * Valide le corps reçu par l'edge. Les identifiants sont des uuid stricts (aucun texte libre ne rejoint une requête).
 * @param {unknown} corps
 * @returns {{ ok: true, params: { orgId: string, question: string, couches: string[], clientId: string|null, equipmentModelId: string|null, nombre: number, genre: string|null } } | { ok: false, code: string }}
 */
export function validerParametres(corps) {
  const c = corps && typeof corps === 'object' ? /** @type {Record<string, unknown>} */ (corps) : {};
  const uuid = (v) => typeof v === 'string' && UUID.test(v);
  if (!uuid(c.org_id)) return { ok: false, code: 'identifiant_invalide' };
  const question = typeof c.question === 'string' ? c.question.trim() : '';
  if (!question) return { ok: false, code: 'question_requise' };
  if (question.length > QUESTION_MAX) return { ok: false, code: 'question_trop_longue' };

  let couches = COUCHES_PAR_DEFAUT;
  if (c.couches !== undefined && c.couches !== null) {
    if (!Array.isArray(c.couches) || !c.couches.length || !c.couches.every((x) => COUCHES.includes(x))) {
      return { ok: false, code: 'couches_invalides' };
    }
    couches = [...new Set(c.couches)];
  }

  for (const cle of ['client_id', 'equipment_model_id']) {
    if (c[cle] !== undefined && c[cle] !== null && !uuid(c[cle])) return { ok: false, code: 'identifiant_invalide' };
  }

  const genre = validerGenre(c);
  if (!genre.ok) return { ok: false, code: 'genre_invalide' };

  let nombre = RECHERCHE.nombre;
  if (c.nombre !== undefined && c.nombre !== null) {
    if (!Number.isInteger(c.nombre) || c.nombre < 1 || c.nombre > NOMBRE_MAX) return { ok: false, code: 'nombre_invalide' };
    nombre = /** @type {number} */ (c.nombre);
  }

  return {
    ok: true,
    params: {
      orgId: /** @type {string} */ (c.org_id), question, couches,
      clientId: /** @type {string|null} */ (c.client_id ?? null),
      equipmentModelId: /** @type {string|null} */ (c.equipment_model_id ?? null),
      nombre, genre: genre.valeur,
    },
  };
}

/** @param {number|null|undefined} debut @param {number|null|undefined} fin @returns {string} */
export function libellePages(debut, fin) {
  if (!Number.isInteger(debut)) return '';
  return Number.isInteger(fin) && fin !== debut ? `p. ${debut}-${fin}` : `p. ${debut}`;
}

/**
 * Extrait d'un passage : EXTRAIT_MAX caractères au plus, coupé à un blanc (jamais au milieu d'un mot), suivi de « … ».
 * @param {unknown} contenu
 * @returns {string}
 */
export function extraitDe(contenu) {
  const texte = String(contenu ?? '').trim();
  if (texte.length <= EXTRAIT_MAX) return texte;
  const debut = texte.slice(0, EXTRAIT_MAX + 1);
  const coupe = debut.lastIndexOf(' ');
  return `${(coupe > EXTRAIT_MAX / 2 ? debut.slice(0, coupe) : texte.slice(0, EXTRAIT_MAX)).trimEnd()}…`;
}

/**
 * Lignes de `rag_rechercher` → passages rendus à l'appelant, du meilleur score au moins bon.
 * `similarite` est null pour un passage trouvé par les mots seuls : on trie sur `score`, jamais sur elle.
 * @param {Array<Record<string, unknown>>|null|undefined} lignes
 */
export function mettreEnForme(lignes) {
  return [...(Array.isArray(lignes) ? lignes : [])]
    .sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0))
    .map((l) => ({
      passageId: l.passage_id, documentId: l.document_id, couche: l.couche, titre: l.titre, typeDocument: l.document_type,
      pages: libellePages(/** @type {number} */ (l.page_debut), /** @type {number} */ (l.page_fin)),
      pageDebut: l.page_debut, section: l.titre_section ?? null, extrait: extraitDe(l.contenu),
      score: l.score, similarite: l.similarite ?? null, provenance: l.provenance, bucket: l.bucket ?? null, chemin: l.storage_path ?? null,
    }));
}
