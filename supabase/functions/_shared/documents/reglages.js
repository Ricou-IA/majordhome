// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/reglages.js — ne pas éditer.
// src/lib/documents/reglages.js — réglages de l'outil Documents (module PUR, copié pour Deno).
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md. Seule définition : l'ingestion ET la
// recherche lisent le même modèle de vecteurs (une question vectorisée avec un autre modèle que les passages rend des
// résultats faux, sans erreur).

/** Les quatre couches, comme Arpet (app / org / project / user). */
export const COUCHES = Object.freeze(['commune', 'entreprise', 'dossier', 'personnel']);

/** Types de document mutualisés entre toutes les entreprises : ils décrivent un produit. */
export const TYPES_MUTUALISES = Object.freeze(['notice', 'fiche_technique', 'procedure', 'vue_eclatee']);

/**
 * Modèle de vecteurs actif. En changer : ajouter l'index du nouveau modèle par migration, calculer ses vecteurs à
 * côté (`rag_vecteurs` garde une ligne par passage ET par modèle), changer cette constante, puis supprimer l'ancien.
 */
export const MODELE_VECTEURS_ACTIF = Object.freeze({
  cle: 'openai/text-embedding-3-small', fournisseur: 'openai', nom: 'text-embedding-3-small', dimension: 1536,
});

/** Découpage en passages (caractères). Changer une valeur = incrémenter `version` et ré-indexer. */
export const DECOUPAGE = Object.freeze({ cible_min: 1500, cible_max: 2000, minimum: 400, version: 1 });

/** Recherche hybride : valeurs de `rag.match_documents_v15` d'Arpet. */
export const RECHERCHE = Object.freeze({
  nombre: 8, reserve_facteur: 4, reserve_min: 8, seuil: 0.35, k_rrf: 60, bonus_intersection: 1.5, poids_commune: 0.5,
});

/**
 * Couche d'un document d'appareil : sa NATURE décide, pas qui l'envoie (Eric, 2026-11-29). Un type mutualisé va en
 * couche commune quelle que soit la portée ; le reste va au dossier du client (portée « appareil ») ou à l'entreprise.
 * @param {string|null|undefined} documentType `equipment_documents.document_type`
 * @param {string|null|undefined} scope `equipment_documents.scope`
 * @returns {'commune'|'entreprise'|'dossier'}
 */
export function coucheDuDocument(documentType, scope) {
  if (TYPES_MUTUALISES.includes(documentType)) return 'commune';
  return scope === 'appareil' ? 'dossier' : 'entreprise';
}

/** Mention affichée au dépôt d'un document de type mutualisé : son contenu rejoint la couche commune. */
export const MENTION_PARTAGE = 'Document de produit : son contenu sera consultable par toutes les entreprises. Pour un document propre à ce client, choisissez « Autre ».';

/**
 * @param {string|null|undefined} documentType
 * @returns {string|null} la mention de partage, ou null pour un type qui reste dans l'entreprise
 */
export function mentionPartage(documentType) {
  return TYPES_MUTUALISES.includes(documentType) ? MENTION_PARTAGE : null;
}
