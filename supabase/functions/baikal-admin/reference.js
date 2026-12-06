// supabase/functions/baikal-admin/reference.js — validation de la référence commune et des étiquettes par Baikal
// Règles pures (aucun accès) : noms des actions, lecture des demandes, traduction des refus de la base. L'edge
// (index.ts) appelle les RPC `reference_validation_lister`, `reference_validation_agir` (migration 20261207_2) et
// `ref_charger_et_relancer` (migration 20261211_1, qui enveloppe `ref_reference_charger` de 20261207_1) et `rag_sante`. Testé par node : scripts/documents/baikal-reference.test.mjs.

import { cleAlarme } from "../_shared/documents/identification.js";

/** Actions publiées au manifeste. */
export const ACTIONS_REFERENCE = Object.freeze(["reference-a-valider", "reference-agir", "reference-charger", "documents-sante"]);

/** Gestes de `reference_validation_agir`. */
export const GESTES_REFERENCE = Object.freeze(["accepter", "rejeter", "corriger", "ajouter", "rattacher", "ecarter"]);

/** Clés du lot de `ref_reference_charger`, toutes des tableaux. */
export const CLES_LOT = Object.freeze(["marques", "modeles", "electroniques", "composants", "liens_electroniques", "liens_composants", "alias", "alarmes", "concepts", "metier_heritages", "guides_carte"]);

/** Éléments au plus par appel de chargement, toutes clés confondues. */
export const MAX_ELEMENTS_LOT = 2000;

const LIMITE_DEFAUT = 100;
const LIMITE_MAX = 500;

/** Refus métier (ERRCODE P0001) : le message EST le code, rendu tel quel en 409. */
const REFUS_CONNUS = new Set(["geste_inconnu", "deja_traitee", "cible_inconnue", "marque_modifiee"]);

/** Refus métier de la tranche 3 (ERRCODE P0001) rendus en 400 : le message EST le code. */
const REFUS_400 = new Set(["heritage_cycle", "electronique_modifiee"]);

/** @param {unknown} v @returns {boolean} chaîne non vide une fois rognée */
function texteNonVide(v) {
  return typeof v === "string" && v.trim() !== "";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {unknown} body @returns {Record<string, unknown>} */
function objet(body) {
  return body && typeof body === "object" && !Array.isArray(body) ? /** @type {Record<string, unknown>} */ (body) : {};
}

/**
 * Lit la demande de liste : `limite` (1..500, 100 par défaut) et `apres` (uuid, curseur) facultatifs.
 * @param {unknown} body
 * @returns {{ ok: true, limite: number, apres: string | null } | { ok: false, detail: string }}
 */
export function lireListe(body) {
  const b = objet(body);
  let limite = LIMITE_DEFAUT;
  if (b.limite !== undefined && b.limite !== null) {
    if (typeof b.limite !== "number" || !Number.isInteger(b.limite) || b.limite < 1 || b.limite > LIMITE_MAX) {
      return { ok: false, detail: `limite : entier de 1 à ${LIMITE_MAX}` };
    }
    limite = b.limite;
  }
  let apres = null;
  if (b.apres !== undefined && b.apres !== null) {
    if (typeof b.apres !== "string" || !UUID.test(b.apres.trim())) return { ok: false, detail: "apres : uuid attendu" };
    apres = b.apres.trim();
  }
  return { ok: true, limite, apres };
}

/**
 * Lit un geste de validation : geste connu, id (uuid), correction (objet ou null), auteur (≤ 200 caractères).
 * @param {unknown} body
 * @returns {{ ok: true, geste: string, id: string, correction: Record<string, unknown> | null, auteur: string | null } | { ok: false, detail: string }}
 */
export function lireAgir(body) {
  const b = objet(body);
  if (typeof b.geste !== "string" || !GESTES_REFERENCE.includes(b.geste)) {
    return { ok: false, detail: `geste : l'un de ${GESTES_REFERENCE.join(", ")}` };
  }
  const id = typeof b.id === "string" ? b.id.trim() : "";
  if (!UUID.test(id)) return { ok: false, detail: "id : uuid attendu" };
  let correction = null;
  if (b.correction !== undefined && b.correction !== null) {
    if (typeof b.correction !== "object" || Array.isArray(b.correction)) return { ok: false, detail: "correction : objet attendu" };
    correction = /** @type {Record<string, unknown>} */ (b.correction);
    // La carte d'une alarme est facultative dans la correction (la base prend celle de la proposition et refuse une
    // autre) ; fournie, elle doit être une clé non vide.
    if (b.geste === "ajouter" && correction.electronique !== undefined && !texteNonVide(correction.electronique)) {
      return { ok: false, detail: "correction.electronique : clé non vide attendue" };
    }
  }
  const auteur = typeof b.auteur === "string" ? b.auteur.trim().slice(0, 200) : "";
  return { ok: true, geste: b.geste, id, correction, auteur: auteur || null };
}

/**
 * Lit un lot de chargement : objet de tableaux aux clés connues, 2 000 éléments au plus en tout.
 * @param {unknown} body
 * @returns {{ ok: true, lot: Record<string, unknown[]> } | { ok: false, detail: string }}
 */
export function lireCharger(body) {
  const b = objet(body);
  const l = b.lot;
  if (!l || typeof l !== "object" || Array.isArray(l)) return { ok: false, detail: "lot : objet attendu" };
  const lot = /** @type {Record<string, unknown>} */ (l);
  let total = 0;
  for (const cle of Object.keys(lot)) {
    if (!CLES_LOT.includes(cle)) return { ok: false, detail: `lot : clé inconnue (${cle})` };
    if (!Array.isArray(lot[cle])) return { ok: false, detail: `lot.${cle} : tableau attendu` };
    total += /** @type {unknown[]} */ (lot[cle]).length;
  }
  // Une alarme n'existe que sous sa carte : refus de forme avant tout appel.
  for (const a of /** @type {unknown[]} */ (lot.alarmes ?? [])) {
    if (!a || typeof a !== "object" || Array.isArray(a)) return { ok: false, detail: "lot.alarmes : objets attendus" };
    if (!texteNonVide(/** @type {Record<string, unknown>} */ (a).electronique)) return { ok: false, detail: "lot.alarmes : electronique obligatoire" };
    // Un code (« A05 ») ou un message d'afficheur sans code (« NO PELLET ») : même clé que la base (ref_cle_alarme).
    const code = /** @type {Record<string, unknown>} */ (a).code;
    if (typeof code !== "string" || cleAlarme(code) === "") return { ok: false, detail: "lot.alarmes : code illisible (ni code ni message)" };
  }
  for (const h of /** @type {unknown[]} */ (lot.metier_heritages ?? [])) {
    const o = /** @type {Record<string, unknown>} */ (h && typeof h === "object" && !Array.isArray(h) ? h : {});
    if (!texteNonVide(o.metier) || !texteNonVide(o.herite_de)) return { ok: false, detail: "lot.metier_heritages : metier et herite_de obligatoires" };
  }
  // Un guide déclare la carte électronique d'un document par son empreinte : les deux sont obligatoires.
  for (const g of /** @type {unknown[]} */ (lot.guides_carte ?? [])) {
    const o = /** @type {Record<string, unknown>} */ (g && typeof g === "object" && !Array.isArray(g) ? g : {});
    if (!texteNonVide(o.empreinte) || !texteNonVide(o.electronique)) return { ok: false, detail: "lot.guides_carte : empreinte et electronique obligatoires" };
  }
  if (total === 0) return { ok: false, detail: "lot : au moins un élément" };
  if (total > MAX_ELEMENTS_LOT) return { ok: false, detail: `lot : ${MAX_ELEMENTS_LOT} éléments au plus par appel` };
  return { ok: true, lot: /** @type {Record<string, unknown[]>} */ (lot) };
}

/**
 * Traduit une erreur de la base en réponse. Seuls les codes connus sortent : jamais un message brut de la base.
 * 23505 (clé déjà prise, `ajouter`) → 409 cle_existante ; 23503 (clé étrangère : marque, famille, modèle inconnus
 * d'un lot) → 409 reference_inconnue ; 23514 (CHECK : format de clé, nature) et 23502 (NOT NULL : alarme sans carte) → 400 valeur_refusee ; 22P02 (valeur
 * illisible : nombre, booléen, intervalle d'années) → 400 invalid_body.
 * @param {{ code?: string, message?: string } | null | undefined} error
 * @returns {{ statut: number, corps: { error: string } }}
 */
export function reponseErreurReference(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  const message = typeof error?.message === "string" ? error.message : "";
  if (code === "P0002" && message === "document_inconnu") return { statut: 400, corps: { error: "document_inconnu" } };
  if (code === "P0002") return { statut: 404, corps: { error: "introuvable" } };
  if (code === "22023" || code === "22P02") return { statut: 400, corps: { error: "invalid_body" } };
  // Contraintes de la référence : jamais le message brut (il cite la clé et la table).
  if (code === "23505") return { statut: 409, corps: { error: "cle_existante" } };
  if (code === "23503") return { statut: 409, corps: { error: "reference_inconnue" } };
  if (code === "23514" || code === "23502") return { statut: 400, corps: { error: "valeur_refusee" } };
  if (code === "P0001" && REFUS_400.has(message)) return { statut: 400, corps: { error: message } };
  if (code === "P0001" && REFUS_CONNUS.has(message)) return { statut: 409, corps: { error: message } };
  return { statut: 500, corps: { error: "ecriture_impossible" } };
}
