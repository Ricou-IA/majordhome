// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/ia/credits.js — ne pas éditer.
// src/lib/ia/credits.js — règles des crédits IA (module PUR, copié pour Deno par sync:tournee-engine).
// Aucun import React / Supabase / alias : seul `../modules.js` (relatif, lui aussi copié).
import { moduleActif } from '../modules.js';

/** Valeur d'un crédit, en dollars. */
export const VALEUR_CREDIT_USD = 0.01;

/** Crédits offerts par mois et par organisation, selon le palier. */
export const DOTATIONS = Object.freeze({ simple: 300, ia: 5000 });

/** Durée (minutes) pendant laquelle une réservation de crédits reste valable. */
export const DUREE_RESERVATION_MIN = 15;

/**
 * Usages facturés en crédits : libellé affiché, estimation réservée avant l'appel
 * (en crédits) et modèle utilisé (null = pas d'appel modèle direct).
 */
export const USAGES = Object.freeze({
  question_notice: { libelle: 'Question à la notice', estimation: 3, modele: 'claude-haiku-5-5' },
  recherche_web: { libelle: 'Recherche sur le web', estimation: 120, modele: 'claude-opus-4-8' },
  preparation_document: { libelle: 'Préparation d’un document', estimation: 0, modele: 'claude-sonnet-5-5' },
  recherche_documents: { libelle: 'Recherche dans les documents', estimation: 0, modele: null },
  classement_document: { libelle: 'Classement d’un document', estimation: 0, modele: 'claude-haiku-5-5' },
  // Étiquetage (passe « identifier » de documents-ingestion) : payé par la plateforme, journalisé à 0 crédit.
  identification_document: { libelle: 'Identification d’un document', estimation: 0, modele: 'claude-haiku-5-5' },
  // Enrichissement des passages du RAG (cron documents-ingestion) : payé par la plateforme, journalisé à 0 crédit.
  enrichissement_passages: { libelle: 'Enrichissement des passages', estimation: 0, modele: 'claude-haiku-5-5' },
  // Mesuré par le banc du 2026-12-04 : une question ISOLÉE (cache froid) coûte 0,1315 $ puis 0,1293 $, soit 14 puis
  // 13 crédits ; on affiche le plus haut. Enchaînées en moins de cinq minutes, les questions coûtent ≈ 0,011 $.
  question_base: { libelle: 'Question à la base', estimation: 14, modele: 'claude-sonnet-5-5' },
  // Estimation provisoire (calcul : ≈ 0,001 $ la question avec Haiku), à fixer par le banc de réponses.
  question_documents: { libelle: 'Question à la documentation', estimation: 1, modele: 'claude-haiku-5-5' },
});

/**
 * Tarifs par modèle, en dollars par million de jetons.
 * Relevé le 2026-11-28, tarifs publics Anthropic (cache du 2026-11-03) ; à revérifier si la facture diverge.
 * `seuilJetons` / `auDela` : tarifs applicables quand le prompt dépasse le seuil de jetons d'entrée.
 */
export const TARIFS_MODELES = Object.freeze({
  'claude-haiku-5-5': {
    entree: 0.10, sortie: 0.50, cacheEcriture: 0.125, cacheLecture: 0.01,
    seuilJetons: 100000,
    auDela: { entree: 0.50, sortie: 2.50, cacheEcriture: 0.625, cacheLecture: 0.05 },
  },
  'claude-sonnet-5-5': { entree: 2.00, sortie: 10.00, cacheEcriture: 2.50, cacheLecture: 0.10 },
  'claude-opus-4-8': { entree: 5.00, sortie: 25.00, cacheEcriture: 6.25, cacheLecture: 0.50 },
});

/**
 * Palier de l'abonnement d'une organisation.
 * @param {object|null|undefined} settings réglages de l'organisation
 * @returns {'simple'|'ia'}
 */
export function palierDe(settings) {
  return moduleActif(settings, 'ia') ? 'ia' : 'simple';
}

/**
 * Crédits dus pour un coût en dollars (arrondi au crédit supérieur, jamais négatif).
 * @param {number} usd
 * @returns {number}
 */
export function creditsDepuisCout(usd) {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return 0;
  return Math.max(0, Math.ceil(usd / VALEUR_CREDIT_USD - 1e-9));
}

/**
 * Coût en dollars d'un appel modèle.
 * @param {string} modele
 * @param {{ input_tokens?: number, output_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number }} usage
 * @returns {number|null} null si le modèle est inconnu
 */
export function coutUsd(modele, usage) {
  const t = Object.hasOwn(TARIFS_MODELES, modele) ? TARIFS_MODELES[modele] : null;
  if (!t) return null;
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const entree = n(usage?.input_tokens);
  const sortie = n(usage?.output_tokens);
  const ecriture = n(usage?.cache_creation_input_tokens);
  const lecture = n(usage?.cache_read_input_tokens);
  const grille = t.seuilJetons && entree + ecriture + lecture > t.seuilJetons ? t.auDela : t;
  return (entree * grille.entree + sortie * grille.sortie
    + ecriture * grille.cacheEcriture + lecture * grille.cacheLecture) / 1e6;
}

const FORMAT_PARIS = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});

/** Heure murale de Paris d'un instant, sous forme de parties numériques. */
function partiesParis(ms) {
  const o = {};
  for (const p of FORMAT_PARIS.formatToParts(new Date(ms))) o[p.type] = Number(p.value);
  return o;
}

/** Décalage (ms) de Paris par rapport à UTC à un instant donné. */
function decalageParis(ms) {
  const p = partiesParis(ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** Instant UTC (ms) de minuit à Paris le 1er du mois (annee, mois 0-11). */
function debutMoisParis(annee, mois) {
  const mural = Date.UTC(annee, mois, 1);
  let ms = mural - decalageParis(mural);
  ms = mural - decalageParis(ms);
  return ms;
}

/**
 * Bornes du mois civil, à l'heure de Paris, de la date donnée.
 * @param {Date} date
 * @returns {{ debut: string, fin: string }} ISO UTC (fin exclue)
 */
export function moisParis(date) {
  const p = partiesParis(date.getTime());
  const suivant = new Date(Date.UTC(p.year, p.month, 1));
  return {
    debut: new Date(debutMoisParis(p.year, p.month - 1)).toISOString(),
    fin: new Date(debutMoisParis(suivant.getUTCFullYear(), suivant.getUTCMonth())).toISOString(),
  };
}
