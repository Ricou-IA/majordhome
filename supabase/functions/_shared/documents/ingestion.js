// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/ingestion.js — ne pas éditer.
// src/lib/documents/ingestion.js — règles de l'ingestion en tâche de fond (module PUR, copié pour Deno).
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md § 5.4 et § 6. L'edge documents-ingestion ne
// décide rien : elle demande ici l'étape suivante et la forme de ce qu'elle écrit.
import { coutVecteursUsd } from './vecteursLots.js';
import { MODELE_VECTEURS_ACTIF } from './reglages.js';

/** Couches traitées par l'ingestion dans ce projet (les autres sont en file et attendent une décision). */
export const COUCHES_TRAITEES = Object.freeze(['commune']);

/**
 * Coût constaté de la lecture par l'image, par page, en dollars (claude-sonnet-5-5) : mesuré le 2026-11-30 sur
 * 78 pages lues par l'image (1,41 $ pour les 8 documents du banc), soit près du double de la première mesure
 * (0,0095 $, 9 pages de la notice Lodi 10 le 2026-11-29). Sert à l'ESTIMATION du stock.
 */
export const COUT_LECTURE_PAGE_USD = 0.018;
const CARACTERES_PAR_JETON = 4;

/**
 * Étape suivante d'un document pris par l'ingestion.
 * @param {{ couche?: string, copieCommune?: boolean, texte?: 'absent'|'en_cours'|'pret'|'echec', passagesEcrits?: boolean, vecteursEcrits?: boolean }|null} d
 * @returns {'ignorer'|'copier'|'preparer'|'decouper'|'vectoriser'|'terminer'|'echec'}
 */
export function etapeSuivante(d) {
  if (!d || !COUCHES_TRAITEES.includes(d.couche)) return 'ignorer';
  if (!d.copieCommune) return 'copier';
  if (d.texte === 'echec') return 'echec';
  if (d.texte !== 'pret') return 'preparer';
  if (!d.passagesEcrits) return 'decouper';
  if (!d.vecteursEcrits) return 'vectoriser';
  return 'terminer';
}

/**
 * Chemin de la copie d'un document commun dans le compartiment `documents-communs` : tiré de l'empreinte de contenu,
 * donc le même pour toutes les entreprises. `null` si l'empreinte n'est pas une clé de contenu (« chemin:… »).
 * @param {string|null|undefined} empreinte
 * @returns {string|null}
 */
export function cheminCopieCommune(empreinte) {
  const m = /^(etag|md5):([A-Za-z0-9-]{1,180})$/.exec(String(empreinte ?? ''));
  return m ? `${m[1]}_${m[2].toLowerCase()}.pdf` : null;
}

/**
 * Lignes d'un lot pour `rag_passages_ecrire` (l'id est fourni par l'appelant : les vecteurs s'y rattachent).
 * @param {Array<{ ordre: number, pageDebut: number, pageFin: number, titreSection: string|null, contenu: string, contenuIndexe: string }>} passages
 * @param {() => string} nouvelId
 * @returns {Array<{ id: string, ordre: number, page_debut: number, page_fin: number, titre_section: string|null, contenu: string, contenu_indexe: string }>}
 */
export function lignesDePassages(passages, nouvelId) {
  return (passages || []).map((p) => ({
    id: nouvelId(), ordre: p.ordre, page_debut: p.pageDebut, page_fin: p.pageFin, titre_section: p.titreSection ?? null,
    contenu: p.contenu, contenu_indexe: p.contenuIndexe,
  }));
}

/**
 * Découpe une liste en lots (100 par défaut : limite de 8 s d'une écriture par PostgREST, vécue par Arpet).
 * @template T
 * @param {T[]} liste
 * @param {number} [taille]
 * @returns {T[][]}
 */
export function enLots(liste, taille = 100) {
  const lots = [];
  for (let i = 0; i < (liste || []).length; i += taille) lots.push(liste.slice(i, i + taille));
  return lots;
}

/**
 * Estimation du coût d'ingestion d'un document, sans aucun appel payant : pages à lire par l'image (lecture) et
 * caractères à vectoriser.
 * @param {{ nbPages: number, pagesALire: number, caracteres: number }} mesure
 * @returns {{ nb_pages: number, pages_a_lire: number, caracteres: number, cout_lecture_usd: number, cout_vecteurs_usd: number }}
 */
export function estimationDuDocument(mesure) {
  const pages = Math.max(0, Number(mesure?.pagesALire) || 0);
  const caracteres = Math.max(0, Number(mesure?.caracteres) || 0);
  return {
    nb_pages: Math.max(0, Number(mesure?.nbPages) || 0),
    pages_a_lire: pages,
    caracteres,
    cout_lecture_usd: pages * COUT_LECTURE_PAGE_USD,
    cout_vecteurs_usd: coutVecteursUsd(MODELE_VECTEURS_ACTIF.cle, caracteres / CARACTERES_PAR_JETON) ?? 0,
  };
}

/**
 * Totaux des estimations d'un ensemble de documents ; un document sans estimation (`null`) est compté « non mesuré »,
 * jamais à zéro.
 * @param {Array<{ nb_pages?: number, pages_a_lire?: number, cout_lecture_usd?: number, cout_vecteurs_usd?: number }|null>} estimations
 */
export function resumeEstimations(estimations) {
  const liste = estimations || [];
  const mesures = liste.filter((e) => e && typeof e === 'object');
  const somme = (cle) => mesures.reduce((n, e) => n + (Number(e[cle]) || 0), 0);
  return {
    documents: liste.length,
    mesures: mesures.length,
    non_mesures: liste.length - mesures.length,
    pages: somme('nb_pages'),
    pages_a_lire: somme('pages_a_lire'),
    cout_lecture_usd: somme('cout_lecture_usd'),
    cout_vecteurs_usd: somme('cout_vecteurs_usd'),
    cout_usd: somme('cout_lecture_usd') + somme('cout_vecteurs_usd'),
  };
}
