// supabase/functions/baikal-admin/documents.js — administration de la bibliothèque commune des documents par Baikal
// Règles pures (aucun accès) : noms des actions, lecture de la demande, traduction des refus de la base. L'edge
// (index.ts) appelle les RPC `bibliotheque_admin_lister` et `bibliotheque_admin_agir` (migration 20261203_3).
// Testé par node : scripts/documents/baikal-documents.test.mjs.

/** Actions publiées au manifeste : la liste, puis les trois gestes (corps `{ document_id, auteur }`). */
export const ACTIONS_DOCUMENTS = Object.freeze(["documents", "document-preparer", "document-relancer", "document-retirer-partage"]);

const GESTES = Object.freeze({
  "document-preparer": "preparer",
  "document-relancer": "relancer",
  "document-retirer-partage": "retirer_partage",
});

/** Refus métier de `bibliotheque_admin_agir` (ERRCODE P0001) : le message EST le code, rendu tel quel en 409. */
const REFUS_CONNUS = new Set(["deja_pret", "en_echec", "pas_en_echec", "document_releve", "retrait_incomplet"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Geste de la base pour une action de l'edge.
 * @param {unknown} action
 * @returns {'preparer'|'relancer'|'retirer_partage'|null} null pour la liste ou une action inconnue
 */
export function gesteDe(action) {
  return typeof action === "string" && Object.hasOwn(GESTES, action) ? GESTES[action] : null;
}

/**
 * Lit le corps d'un geste : identifiant du document (uuid) et auteur facultatif (texte, 200 caractères au plus).
 * @param {unknown} body
 * @returns {{ ok: true, documentId: string, auteur: string | null } | { ok: false, detail: string }}
 */
export function lireDemande(body) {
  const b = body && typeof body === "object" ? /** @type {Record<string, unknown>} */ (body) : {};
  const id = typeof b.document_id === "string" ? b.document_id.trim() : "";
  if (!UUID.test(id)) return { ok: false, detail: "document_id : uuid attendu" };
  const auteur = typeof b.auteur === "string" ? b.auteur.trim().slice(0, 200) : "";
  return { ok: true, documentId: id, auteur: auteur || null };
}

/**
 * Traduit une erreur de la base en réponse. Seuls les codes connus sortent : jamais un message brut de la base.
 * @param {{ code?: string, message?: string } | null | undefined} error
 * @returns {{ statut: number, corps: { error: string } }}
 */
export function reponseErreur(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  const message = typeof error?.message === "string" ? error.message : "";
  if (code === "P0002") return { statut: 404, corps: { error: "document_introuvable" } };
  if (code === "22023") return { statut: 400, corps: { error: "invalid_body" } };
  if (code === "P0001" && REFUS_CONNUS.has(message)) return { statut: 409, corps: { error: message } };
  return { statut: 500, corps: { error: "ecriture_impossible" } };
}
