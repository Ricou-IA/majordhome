// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/reglages.js — ne pas éditer.
// src/lib/documents/reglages.js — réglages de l'outil Documents (module PUR, copié pour Deno).
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md. Seule définition : l'ingestion ET la
// recherche lisent le même modèle de vecteurs (une question vectorisée avec un autre modèle que les passages rend des
// résultats faux, sans erreur).

/** Les quatre couches, comme Arpet (app / org / project / user). */
export const COUCHES = Object.freeze(['commune', 'entreprise', 'dossier', 'personnel']);

/** Types de document mutualisés entre toutes les entreprises : ils décrivent un produit. */
export const TYPES_MUTUALISES = Object.freeze(['notice', 'fiche_technique', 'procedure', 'vue_eclatee', 'bulletin']);

/**
 * Modèle de vecteurs actif. En changer : ajouter l'index du nouveau modèle par migration, calculer ses vecteurs à
 * côté (`rag_vecteurs` garde une ligne par passage ET par modèle), changer cette constante, puis supprimer l'ancien.
 */
export const MODELE_VECTEURS_ACTIF = Object.freeze({
  cle: 'openai/text-embedding-3-small', fournisseur: 'openai', nom: 'text-embedding-3-small', dimension: 1536,
});

/** Découpage en passages (caractères). Changer une valeur = incrémenter `version` et ré-indexer. */
export const DECOUPAGE = Object.freeze({ cible_min: 1500, cible_max: 2000, minimum: 400, version: 2 });

/** Recherche hybride : valeurs de `rag.match_documents_v15` d'Arpet. */
export const RECHERCHE = Object.freeze({
  nombre: 8, reserve_facteur: 4, reserve_min: 8, seuil: 0.35, k_rrf: 60, bonus_intersection: 1.5, poids_commune: 0.5,
});

/**
 * Couche d'un document d'appareil. « Ce client seulement » l'emporte (Eric, 2026-12-01, recette R403) : un document
 * déposé pour UN appareil va au dossier du client, quel que soit son type — l'écran lui dit « visible seulement sur
 * cet appareil », son contenu ne part donc jamais chez les autres entreprises. Pour un document du modèle ou de la
 * marque, sa NATURE décide (Eric, 2026-11-29) : un type mutualisé va en couche commune, le reste à l'entreprise.
 * Même règle en base : majordhome.rag_enfiler_equipment_document (migration 20261202_1).
 * @param {string|null|undefined} documentType `equipment_documents.document_type`
 * @param {string|null|undefined} scope `equipment_documents.scope` (absente = « modèle », l'ancien comportement)
 * @returns {'commune'|'entreprise'|'dossier'}
 */
export function coucheDuDocument(documentType, scope) {
  if (scope === 'appareil') return 'dossier';
  return TYPES_MUTUALISES.includes(documentType) ? 'commune' : 'entreprise';
}

/** Mention affichée au dépôt d'un document dont le contenu rejoint la couche commune. */
export const MENTION_PARTAGE = 'Document de produit : son contenu sera consultable par toutes les entreprises. Pour un document propre à ce client, choisissez « Cet appareil ».';

/**
 * @param {string|null|undefined} documentType
 * @param {string|null|undefined} scope portée choisie au dépôt
 * @returns {string|null} la mention de partage, ou null quand le contenu reste dans l'entreprise
 */
export function mentionPartage(documentType, scope) {
  return coucheDuDocument(documentType, scope) === 'commune' ? MENTION_PARTAGE : null;
}

/** Mention affichée au dépôt pour un modèle ou une marque : le type n'est pas encore connu (l'IA le posera). */
export const MENTION_PARTAGE_AU_DEPOT = 'S\'il s\'agit d\'un document de produit, son contenu sera consultable par toutes les entreprises.';

/**
 * Au dépôt, le déposant ne choisit plus de type : la mention ne dépend que de la portée.
 * @param {string|null|undefined} scope portée choisie au dépôt
 * @returns {string|null} la mention, ou null pour « cet appareil » (le contenu reste au dossier du client)
 */
export function mentionPartageAuDepot(scope) {
  return scope === 'modele' || scope === 'marque' ? MENTION_PARTAGE_AU_DEPOT : null;
}
