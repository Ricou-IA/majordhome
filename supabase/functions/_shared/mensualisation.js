// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/mensualisation.js — ne pas éditer.
// src/lib/mensualisation.js
// ============================================================================
// Règles PURES de la mensualisation du contrat d'entretien (prélèvement SEPA
// mensuel par Stripe). Un seul import admis : './datesFr.js' (module pur, jours
// fériés), copié lui aussi à plat vers supabase/functions/_shared/. Ce fichier est
// copié tel quel vers supabase/functions/_shared/ (scripts/sync-tournee-engine.mjs).
// Spec : cahier d'origine du 2026-12-12 (docs/superpowers/specs/2026-12-12-mensualisation-entretien-*-design.md)
// Passage à Stripe (avenant) : docs/superpowers/specs/2026-12-13-mensualisation-passage-stripe-design.md
//
// Montants : TOUS en centimes entiers. Seule enCentimes() convertit des euros.
// Dates : chaînes 'AAAA-MM-JJ'. « Aujourd'hui » est toujours le jour de Paris.
// ============================================================================

import { joursFeries } from './datesFr.js';

export const ETATS_MENSUALISATION = ['en_attente_mandat', 'active', 'en_defaut', 'resiliee', 'terminee', 'abandonnee'];
export const ETATS_ECHEANCE = ['prevue', 'soumise', 'confirmee', 'versee', 'echouee', 'annulee', 'rejetee', 'reglee_hors_prelevement'];
/** États qui comptent comme payés (solde dû, fin de mensualisation). */
export const ETATS_PAYES = ['confirmee', 'versee', 'reglee_hors_prelevement'];

export const TEXTE_ENGAGEMENT_DEFAUT =
  "Vous vous engagez pour l'année {{ANNEE}}. Si un prélèvement est annulé, le reste de l'année reste dû.";

const JOUR_PRELEVEMENT_DEFAUT = 10;
/** Dernier jour (MM-JJ) admis pour la date limite d'adhésion. */
const DATE_LIMITE_MAX = '12-10';
const DELAI_PREMIER_PRELEVEMENT_DEFAUT = 7;
/** Délai maximal entre l'activation du mandat et le premier prélèvement (revue finale). */
const DELAI_PREMIER_PRELEVEMENT_MAX = 14;

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

// ── Dates (jour de Paris, arithmétique en UTC pour éviter tout décalage d'heure d'été) ──

const formatParis = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Jour de Paris d'un instant, 'AAAA-MM-JJ'. */
export function jourDeParis(instant = new Date()) {
  return formatParis.format(instant);
}

/** Année de Paris d'un instant. */
export function anneeDeParis(instant = new Date()) {
  return Number(jourDeParis(instant).slice(0, 4));
}

const deux = (n) => String(n).padStart(2, '0');

function lireDate(texte) {
  const [a, m, j] = String(texte).split('-').map(Number);
  return { a, m, j };
}

function ajouterJours(texte, n) {
  const { a, m, j } = lireDate(texte);
  const d = new Date(Date.UTC(a, m - 1, j + n));
  return `${d.getUTCFullYear()}-${deux(d.getUTCMonth() + 1)}-${deux(d.getUTCDate())}`;
}

/** Vraie date du calendrier, au format AAAA-MM-JJ. */
function dateValide(texte) {
  if (typeof texte !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texte)) return false;
  const { a, m, j } = lireDate(texte);
  const d = new Date(Date.UTC(a, m - 1, j));
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j;
}

// ── Passage quotidien des prélèvements (jours ouvrés, heure de Paris) ──

/** Retard (en jours) à partir duquel le bureau est alerté. */
export const RETARD_ALERTE_JOURS = 3;
/** Au-delà de ce retard (en jours), une échéance n'est jamais prélevée toute seule. */
export const RETARD_BLOCAGE_JOURS = 10;
/** Heures de Paris où le passage planifié prélève (7 h et 8 h). */
export const HEURES_PRELEVEMENT = [7, 8];

const formatHeureParis = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23',
});

function heureDeParis(instant) {
  const partie = formatHeureParis.formatToParts(instant).find((p) => p.type === 'hour');
  return Number(partie?.value);
}

/** Jour ouvré : lundi à vendredi, hors jours fériés de métropole. Date impossible → faux. */
export function estJourOuvre(date) {
  if (!dateValide(date)) return false;
  const { a, m, j } = lireDate(date);
  const jourSemaine = new Date(Date.UTC(a, m - 1, j)).getUTCDay(); // 0 = dimanche
  if (jourSemaine === 0 || jourSemaine === 6) return false;
  return !joursFeries(a).includes(date);
}

/** Le passage planifié peut-il prélever à cet instant ? Jour ouvré de Paris, à 7 h ou 8 h de Paris. */
export function passageOuvert(instant = new Date()) {
  return estJourOuvre(jourDeParis(instant)) && HEURES_PRELEVEMENT.includes(heureDeParis(instant));
}

/** Première date de prélèvement estimée avant la signature : adhésion + délai. */
export function premiereDateEstimee(dateAdhesion, delaiJours) {
  return ajouterJours(dateAdhesion, Number(delaiJours) || 0);
}

// ── Montants ──

/** Euros (nombre ou texte, virgule acceptée) → centimes entiers ; invalide ou négatif → 0. */
export function enCentimes(montantEuros) {
  const n = typeof montantEuros === 'string' ? Number(montantEuros.trim().replace(',', '.')) : Number(montantEuros);
  if (montantEuros === null || montantEuros === undefined || !Number.isFinite(n) || n < 0) return 0;
  // toPrecision écarte le bruit binaire (1.005 * 100 = 100.49999999999999).
  return Math.round(Number((n * 100).toPrecision(15)));
}

function formaterMontant(centimes) {
  const euros = String(Math.floor(centimes / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${euros},${deux(centimes % 100)} €`;
}

/** « 12 prélèvements », « 1 prélèvement » : {{NOMBRE_PRELEVEMENTS}} de l'e-mail de confirmation. */
export function libelleNombrePrelevements(nombre) {
  const n = Number(nombre) || 0;
  return `${n} prélèvement${n > 1 ? 's' : ''}`;
}

// ── Réglages ──

/** Ce que comprend la visite annuelle : liste de départ, tant que l'entreprise n'a rien enregistré (clé absente). */
export const PRESTATIONS_DEFAUT = [
  'Contrôle général de l’installation et réglages',
  'Nettoyage des composants principaux',
  'Ramonage des conduits, si l’appareil en a',
  'Vérification des éléments de sécurité',
  'Attestation d’entretien et rapport de visite',
];
const PRESTATIONS_MAX = 10;
const PRESTATION_LONGUEUR_MAX = 120;

/**
 * Lignes non vides (texte rogné), 10 au plus, 120 caractères chacune. Clé absente (jamais enregistrée) → liste de
 * départ ; liste enregistrée, même vide → telle quelle (vide : la rubrique n'est pas montrée au client).
 */
function prestationsReglees(valeur) {
  if (!Array.isArray(valeur)) return PRESTATIONS_DEFAUT;
  const lignes = valeur
    .filter((l) => typeof l === 'string' && l.trim())
    .map((l) => l.trim().slice(0, PRESTATION_LONGUEUR_MAX).trim())
    .slice(0, PRESTATIONS_MAX);
  return lignes;
}

/**
 * Réglages de l'organisation, lus dans settings.mensualisation (clés snake_case du cahier § 7).
 * `maintenant` sert uniquement à l'année par défaut (testabilité).
 */
export function reglagesMensualisation(settings, maintenant = new Date()) {
  const m = settings?.mensualisation && typeof settings.mensualisation === 'object' ? settings.mensualisation : {};
  const annee = Number.isInteger(m.annee) ? m.annee : anneeDeParis(maintenant);
  const jour = Number(m.jour_prelevement);
  const delai = Number(m.delai_premier_prelevement_jours);
  const texte = typeof m.texte_engagement === 'string' && m.texte_engagement.trim() ? m.texte_engagement : TEXTE_ENGAGEMENT_DEFAUT;
  const limite = typeof m.date_limite_adhesion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date_limite_adhesion)
    ? m.date_limite_adhesion
    : `${annee}-11-30`;
  return {
    enabled: m.enabled === true,
    annee,
    jourPrelevement: Number.isFinite(jour) && m.jour_prelevement !== null && m.jour_prelevement !== ''
      ? Math.min(28, Math.max(1, Math.floor(jour)))
      : JOUR_PRELEVEMENT_DEFAUT,
    delaiPremierPrelevementJours: Number.isFinite(delai) && delai >= 0 && m.delai_premier_prelevement_jours !== null && m.delai_premier_prelevement_jours !== ''
      ? Math.min(DELAI_PREMIER_PRELEVEMENT_MAX, Math.floor(delai))
      : DELAI_PREMIER_PRELEVEMENT_DEFAUT,
    montantAnnuelMinimumCentimes: enCentimes(m.montant_annuel_minimum),
    texteEngagement: texte,
    dateLimiteAdhesion: limite,
    prestations: prestationsReglees(m.prestations),
  };
}

/** Nombre saisi (nombre ou texte, virgule acceptée) ; vide ou illisible → NaN. */
function nombreSaisi(v) {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || !v.trim()) return NaN;
  return Number(v.trim().replace(',', '.'));
}

/**
 * Valide le formulaire des blocs « Offre » et « Texte de l'engagement » (mêmes clés snake_case que
 * settings.mensualisation ; le minimum est saisi en euros). Messages en français pour l'administrateur.
 * @returns {{ ok: boolean, erreurs: Record<string, string> }}
 */
export function validerReglagesMensualisation(form) {
  const f = form || {};
  const erreurs = {};

  const jour = nombreSaisi(f.jour_prelevement);
  if (!Number.isInteger(jour) || jour < 1 || jour > 28) erreurs.jour_prelevement = 'Un jour entre 1 et 28, pour que le mois le plus court le compte.';

  const annee = nombreSaisi(f.annee);
  // Mêmes bornes que la base (contract_mensualisations.annee BETWEEN 2000 AND 2100).
  if (!Number.isInteger(annee) || annee < 2000 || annee > 2100) erreurs.annee = 'Une année entre 2000 et 2100, par exemple 2027.';

  const delai = nombreSaisi(f.delai_premier_prelevement_jours);
  if (!Number.isInteger(delai) || delai < 0 || delai > DELAI_PREMIER_PRELEVEMENT_MAX) {
    erreurs.delai_premier_prelevement_jours = `Un nombre entier de jours, de 0 à ${DELAI_PREMIER_PRELEVEMENT_MAX}.`;
  }

  const minimum = nombreSaisi(f.montant_annuel_minimum);
  if (!Number.isFinite(minimum) || minimum < 0) {
    erreurs.montant_annuel_minimum = 'Un montant en euros, 0 ou plus.';
  }

  const limite = f.date_limite_adhesion;
  if (!dateValide(limite)) erreurs.date_limite_adhesion = 'Une date réelle, au format jour / mois / année.';
  else if (!erreurs.annee && Number(limite.slice(0, 4)) !== annee) erreurs.date_limite_adhesion = `La date limite doit tomber en ${annee}.`;
  // Une adhésion après le 10 décembre ferait tomber le premier prélèvement (délai de mandat) l'année suivante.
  else if (!erreurs.annee && limite > `${annee}-${DATE_LIMITE_MAX}`) {
    erreurs.date_limite_adhesion = "La date limite d'adhésion ne peut pas dépasser le 10 décembre : le premier prélèvement tomberait l'année suivante.";
  }

  const texte = typeof f.texte_engagement === 'string' ? f.texte_engagement : '';
  if (!texte.trim()) erreurs.texte_engagement = 'Le texte de l’engagement ne peut pas être vide.';
  else {
    const inconnues = [...new Set((texte.match(/\{\{[^}]*\}\}/g) || []).filter((v) => v !== '{{ANNEE}}'))];
    if (inconnues.length) erreurs.texte_engagement = `Variable non admise : ${inconnues.join(', ')}. Seule {{ANNEE}} est remplacée.`;
  }

  if (f.prestations !== undefined && f.prestations !== null) {
    if (!Array.isArray(f.prestations)) erreurs.prestations = 'Une liste de prestations, une par ligne.';
    else {
      const lignes = f.prestations.filter((l) => typeof l === 'string' && l.trim());
      if (lignes.length > PRESTATIONS_MAX) erreurs.prestations = `${PRESTATIONS_MAX} prestations au plus.`;
      else if (lignes.some((l) => l.trim().length > PRESTATION_LONGUEUR_MAX)) {
        erreurs.prestations = `${PRESTATION_LONGUEUR_MAX} caractères au plus par prestation.`;
      }
    }
  }

  return { ok: Object.keys(erreurs).length === 0, erreurs };
}

// ── Échéancier ──

/**
 * Échéancier de l'année (cahier § 6). N = mois civils de l'adhésion à décembre, mois d'adhésion compris.
 * Échéance 1 = première date possible ; k ≥ 2 = `jour` du (k−1)ᵉ mois après l'adhésion, repoussé au
 * lendemain de la précédente si elle ne lui est pas strictement postérieure. floor(total / N) partout,
 * le reste des centimes sur l'échéance 1.
 */
export function calculerEcheancier({ totalCentimes, dateAdhesion, premiereDatePossible, jour, annee }) {
  if (!Number.isInteger(totalCentimes) || totalCentimes <= 0) return { ok: false, code: 'total_invalide' };
  if (!dateValide(dateAdhesion) || !dateValide(premiereDatePossible) || premiereDatePossible < dateAdhesion
    || !Number.isInteger(jour) || jour < 1 || jour > 28) return { ok: false, code: 'date_invalide' };
  const adhesion = lireDate(dateAdhesion);
  if (adhesion.a !== annee) return { ok: false, code: 'hors_annee' };
  const n = 12 - adhesion.m + 1;
  const part = Math.floor(totalCentimes / n);
  if (part < 1) return { ok: false, code: 'montant_trop_faible' };

  const echeances = [{ rang: 1, date: premiereDatePossible, montantCentimes: part + (totalCentimes - part * n) }];
  for (let k = 2; k <= n; k += 1) {
    const prevue = `${annee}-${deux(adhesion.m + k - 1)}-${deux(jour)}`;
    const precedente = echeances[k - 2].date;
    echeances.push({
      rang: k,
      date: prevue > precedente ? prevue : ajouterJours(precedente, 1),
      montantCentimes: part,
    });
  }
  return { ok: true, echeances };
}

/**
 * Chaîne canonique et déterministe de l'offre montrée au client (montant, année, échéancier, texte).
 * Pas de hachage ici : l'edge la hache en SHA-256.
 */
export function empreinteOffre({ totalCentimes, annee, echeances, texteEngagement }) {
  const lignes = (echeances || []).map((e) => `${e.rang}|${e.date}|${e.montantCentimes}`).join(';');
  return `mensualisation/v1\nannee=${annee}\ntotal=${totalCentimes}\nechéances=${lignes}\ntexte=${texteEngagement}`;
}

/** Une ligne par échéance, « 10 février : 17,75 € », pour l'e-mail. */
export function formatEcheancierTexte(echeances) {
  return (echeances || []).map((e) => {
    const { m, j } = lireDate(e.date);
    return `${j === 1 ? '1er' : j} ${MOIS[m - 1]} : ${formaterMontant(e.montantCentimes)}`;
  }).join('\n');
}

// ── Offre ouverte ? ──

/** L'offre est-elle ouverte pour ce contrat ? Premier refus dans l'ordre du cahier. */
export function offreOuverte({ reglages, stripeActif, contrat, mensualisationVivante, entretienFactureCetteAnnee, clientEmail, aujourdhui }) {
  const refus = (code) => ({ ok: false, code });
  if (reglages?.enabled !== true || stripeActif !== true) return refus('non_ouvert');
  if (aujourdhui > reglages.dateLimiteAdhesion) return refus('offre_fermee');
  if (contrat?.status !== 'active') return refus('contrat_inactif');
  const montant = enCentimes(contrat?.amount);
  if (montant <= 0) return refus('montant_absent');
  if (montant < (reglages.montantAnnuelMinimumCentimes || 0)) return refus('sous_le_minimum');
  if (entretienFactureCetteAnnee === true) return refus('deja_facture');
  if (typeof clientEmail !== 'string' || !clientEmail.trim()) return refus('email_manquant');
  if (mensualisationVivante === true) return refus('deja_mensualise');
  return { ok: true };
}

// ── Événements Stripe et états d'échéance ──

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const estUuid = (v) => typeof v === 'string' && UUID.test(v);
const texteNonVide = (v) => typeof v === 'string' && v.length > 0;
/** Cause d'un échec, en texte, 200 caractères au plus ; absente → null. */
const cause = (v) => (v === null || v === undefined ? null : String(v).slice(0, 200));

const ETAT_PAIEMENT = {
  'payment_intent.processing': 'soumise',
  'payment_intent.succeeded': 'confirmee',
  'payment_intent.payment_failed': 'echouee',
  'payment_intent.canceled': 'annulee',
};

/**
 * Effet d'un événement Stripe `{ id, type, livemode, data: { object } }` (avenant § 5). Tout ce qui ne porte pas
 * les identifiants de la mensualisation (webshop, Pennylane, autres sessions) → `{ cible: 'aucun' }`.
 */
export function effetEvenement(evenement) {
  const aucun = { cible: 'aucun' };
  const type = evenement?.type;
  const objet = evenement?.data?.object;
  if (typeof type !== 'string' || !objet || typeof objet !== 'object') return aucun;
  const meta = objet.metadata && typeof objet.metadata === 'object' ? objet.metadata : {};

  if (type === 'checkout.session.completed' || type === 'checkout.session.expired') {
    if (objet.mode !== 'setup' || !estUuid(meta.mensualisation_id)) return aucun;
    return type === 'checkout.session.completed'
      ? { cible: 'finaliser', mensualisation_id: meta.mensualisation_id, session_id: objet.id }
      : { cible: 'mensualisation', etat: 'abandonnee', mensualisation_id: meta.mensualisation_id, session_id: objet.id };
  }

  const etat = ETAT_PAIEMENT[type];
  if (etat) {
    if (!estUuid(meta.mensualisation_id) || !estUuid(meta.echeance_id)) return aucun;
    let raison = null;
    if (etat === 'echouee') raison = objet.last_payment_error?.code ?? objet.last_payment_error?.decline_code ?? null;
    if (etat === 'annulee') raison = objet.cancellation_reason ?? null;
    return {
      cible: 'echeance', etat, payment_intent_id: objet.id,
      echeance_id: meta.echeance_id, mensualisation_id: meta.mensualisation_id, cause: cause(raison),
    };
  }

  if (type === 'charge.dispute.created') {
    if (!texteNonVide(objet.payment_intent)) return aucun;
    return {
      cible: 'echeance', etat: 'rejetee', payment_intent_id: objet.payment_intent,
      echeance_id: null, mensualisation_id: null, cause: cause(objet.reason ?? null),
    };
  }

  if (type === 'mandate.updated' && objet.status === 'inactive') {
    return { cible: 'mensualisation', etat: 'resiliee', mandate_id: objet.id };
  }

  return aucun;
}

/** Valeur simple (texte, nombre, booléen) ; tout le reste → null. */
const simple = (v) => (['string', 'number', 'boolean'].includes(typeof v) ? v : null);

/**
 * Forme réduite d'un événement Stripe, la SEULE consignée en base : liste fermée de champs, `null` pour ce qui
 * manque. Aucune donnée du client (e-mail, nom, adresse, banque) n'y passe.
 */
export function evenementReduit(evenement) {
  const objet = evenement?.data?.object && typeof evenement.data.object === 'object' ? evenement.data.object : {};
  const meta = objet.metadata && typeof objet.metadata === 'object' ? objet.metadata : {};
  const texte = (v) => (typeof v === 'string' ? v : null);
  return {
    id: simple(evenement?.id),
    type: simple(evenement?.type),
    created: simple(evenement?.created),
    livemode: simple(evenement?.livemode),
    objet: {
      id: simple(objet.id),
      object: simple(objet.object),
      status: simple(objet.status),
      mode: simple(objet.mode),
      payment_intent: simple(objet.payment_intent),
      metadata: {
        org_id: texte(meta.org_id),
        mensualisation_id: texte(meta.mensualisation_id),
        echeance_id: texte(meta.echeance_id),
        contract_id: texte(meta.contract_id),
      },
    },
  };
}

// ── Prélèvement d'une échéance ──

/** Libellé du paiement chez Stripe : « Entretien 2027 — échéance 3/12 — contrat CTR-00457 ». */
export function descriptionEcheance({ annee, rang, nbEcheances, numeroContrat }) {
  const numero = typeof numeroContrat === 'string' ? numeroContrat.trim() : '';
  return `Entretien ${annee} — échéance ${rang}/${nbEcheances}${numero ? ` — contrat ${numero}` : ''}`;
}

/**
 * Issue de la création d'un paiement d'échéance :
 * - `soumise` : Stripe a pris le paiement (`processing` ou `succeeded`) ;
 * - `echouee` : un paiement existe mais il est refusé (statut inattendu, ou erreur portant un paiement) ;
 * - `panne` : rien n'a été créé (réseau, clé, limite de débit, erreur de Stripe) ; l'échéance n'a pas bougé.
 */
export function issuePrelevement({ ok, status, code, statutPaiement, paymentIntentId }) {
  if (ok) {
    return ['processing', 'succeeded'].includes(statutPaiement)
      ? { issue: 'soumise', cause: null }
      : { issue: 'echouee', cause: `statut_${statutPaiement}` };
  }
  if (paymentIntentId) return { issue: 'echouee', cause: code || null };
  return { issue: 'panne', cause: code || `http_${status}` };
}

// ⚠️ Recopiée telle quelle dans la base : majordhome.mensualisation_transition_permise
// (supabase/migrations/20261217_1_mensualisation.sql), vérifiée par scripts/migration-rehearsal/assert-mensualisation.sql.
// Les deux tables doivent rester identiques : toute modification ici exige une migration qui la reporte.
const TRANSITIONS = {
  prevue: ['soumise', 'confirmee', 'versee', 'echouee', 'annulee'],
  soumise: ['confirmee', 'versee', 'echouee', 'annulee'],
  // Un échec tardif (prélèvement SEPA rejeté après confirmation, voire après versement) est possible : jamais perdu.
  confirmee: ['versee', 'rejetee', 'echouee'],
  // Une contestation (litige SEPA) arrive normalement APRÈS le versement.
  echouee: ['soumise', 'confirmee', 'reglee_hors_prelevement'],
  rejetee: ['reglee_hors_prelevement'],
  annulee: [],
  versee: ['rejetee', 'echouee'],
  reglee_hors_prelevement: [],
};

/**
 * Jamais de recul vers un état « à venir » : `reglee_hors_prelevement` et `annulee` sont finales ; `versee` n'accepte que
 * `rejetee` (contestation après versement) et `echouee` (échec tardif signalé par Stripe).
 */
export function transitionEcheancePermise(de, vers) {
  return (TRANSITIONS[de] || []).includes(vers);
}

/** Solde dû = montant annuel − somme des échéances payées. */
export function soldeDuCentimes(totalCentimes, echeances) {
  const paye = (echeances || [])
    .filter((e) => ETATS_PAYES.includes(e.etat))
    .reduce((s, e) => s + e.montantCentimes, 0);
  return Math.max(0, totalCentimes - paye);
}

// ── Récapitulatif hebdomadaire des incidents (e-mail au bureau, lundi 7 h de Paris) ──

/** Heure de Paris où part le récapitulatif du lundi. */
export const HEURE_RECAP = 7;

/**
 * Le récapitulatif part-il à cet instant ? Un lundi, à 7 h de Paris. La tâche planifiée tire à 5 h et à 6 h UTC (le lundi) :
 * 7 h de Paris tombe à 6 h UTC en hiver et à 5 h UTC en été, la bonne heure est donc décidée ici, pas par la planification.
 * Le lundi est vérifié aussi : un appel hors de la tâche (ni le lundi ni à 7 h) ne fait rien, sauf `force` (décidé par l'appelant).
 */
export function heureRecapOuverte(instant = new Date()) {
  const { a, m, j } = lireDate(jourDeParis(instant));
  return new Date(Date.UTC(a, m - 1, j)).getUTCDay() === 1 && heureDeParis(instant) === HEURE_RECAP;
}

/** Les motifs d'un incident, dans les mots du bureau (jamais un code du prestataire de paiement). */
export const MOTIFS_INCIDENT = Object.freeze([
  'Prélèvement refusé', 'Contesté par le client', 'Mandat retiré', 'En retard', 'Contrat clos',
  'Prélèvement en double', 'Sans nouvelle de la banque', 'Paiement à vérifier',
]);

/** Motifs de la section « À vérifier » du récapitulatif (une vérification chez le prestataire de paiement, pas un impayé). */
export const MOTIFS_A_VERIFIER = Object.freeze(['Prélèvement en double', 'Sans nouvelle de la banque', 'Paiement à vérifier']);

/** Durée pendant laquelle un « Paiement à vérifier » reste dans le récapitulatif, à compter du jour où il a été relevé. */
export const JOURS_PAIEMENT_A_VERIFIER = 35;

/**
 * Motif d'un incident, ou `null` s'il n'y en a pas. Un seul motif par ligne, dans cet ordre :
 * - `paiementAVerifier` ⇒ Paiement à vérifier (prélèvement parti sur une échéance close) ;
 * - échéance `rejetee` ⇒ Contesté par le client ; `echouee` ⇒ Prélèvement refusé ;
 * - échéance `soumise` sans nouvelle depuis plus de 14 jours (`sansNouvelle`) ⇒ Sans nouvelle de la banque ;
 * - échéance `prevue` portant la cause « paiements_multiples » (`cause`) ⇒ Prélèvement en double (jamais aussi « En retard ») ;
 * - mensualisation `resiliee` ⇒ Mandat retiré, seulement s'il reste quelque chose à payer (`resteDuCentimes` > 0 ; absent,
 *   il n'est pas contrôlé) ;
 * - échéance `prevue` d'un contrat clos (`contratClos`, dès le premier jour) ⇒ Contrat clos ;
 * - échéance `prevue` en retard de RETARD_ALERTE_JOURS jours ou plus (`enRetard`, décidé par l'appelant) ⇒ En retard.
 */
export function motifIncident({
  etatEcheance, etatMensualisation, enRetard, resteDuCentimes, contratClos, cause, sansNouvelle, paiementAVerifier,
} = {}) {
  if (paiementAVerifier === true) return 'Paiement à vérifier';
  if (etatEcheance === 'rejetee') return 'Contesté par le client';
  if (etatEcheance === 'echouee') return 'Prélèvement refusé';
  if (etatEcheance === 'soumise' && sansNouvelle === true) return 'Sans nouvelle de la banque';
  if (etatEcheance === 'prevue' && cause === 'paiements_multiples') return 'Prélèvement en double';
  if (etatMensualisation === 'resiliee') {
    return resteDuCentimes === undefined || resteDuCentimes === null || resteDuCentimes > 0 ? 'Mandat retiré' : null;
  }
  if (etatEcheance === 'prevue' && contratClos === true) return 'Contrat clos';
  if (etatEcheance === 'prevue' && enRetard === true) return 'En retard';
  return null;
}

/** Semaine ISO 8601 d'un jour 'AAAA-MM-JJ' : `2027-W10`. Sert à la clé d'idempotence du récapitulatif. */
export function semaineIso(date) {
  const { a, m, j } = lireDate(date);
  const d = new Date(Date.UTC(a, m - 1, j));
  const jourSemaine = d.getUTCDay() || 7; // lundi = 1 … dimanche = 7
  d.setUTCDate(d.getUTCDate() + 4 - jourSemaine); // le jeudi de la semaine donne l'année ISO
  const debutAnnee = Date.UTC(d.getUTCFullYear(), 0, 1);
  const semaine = Math.ceil(((d.getTime() - debutAnnee) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${deux(semaine)}`;
}

/**
 * Sépare les incidents : nouveau = `depuis` il y a 7 jours au plus (jour de Paris, 7 inclus pour qu'aucun incident ne
 * passe entre deux lundis) ; au-delà, toujours ouvert. `depuis` : 'AAAA-MM-JJ' (ou un horodatage ISO : seul le jour compte).
 */
export function classerIncidents(incidents, aujourdhui) {
  const nouveaux = [];
  const ouverts = [];
  const limite = ajouterJours(aujourdhui, -7);
  for (const i of incidents || []) {
    (String(i.depuis).slice(0, 10) >= limite ? nouveaux : ouverts).push(i);
  }
  return { nouveaux, ouverts };
}

/**
 * Objet du récapitulatif : « Mensualisation : 1 point à vérifier, 2 incidents cette semaine, 1 toujours ouvert ».
 * `aVerifier` (facultatif) : la première partie est omise quand il est vide. « aucun nouvel incident » n'est dit que s'il
 * reste autre chose à dire.
 */
export function objetRecap({ aVerifier, nouveaux, ouverts }) {
  const v = (aVerifier || []).length;
  const n = nouveaux.length;
  const o = ouverts.length;
  const parts = [];
  if (v > 0) parts.push(`${v} point${v > 1 ? 's' : ''} à vérifier`);
  if (n > 0) parts.push(`${n} incident${n > 1 ? 's' : ''} cette semaine`);
  else if (v === 0 || o > 0) parts.push('aucun nouvel incident');
  if (o > 0) parts.push(`${o} toujours ouvert${o > 1 ? 's' : ''}`);
  return `Mensualisation : ${parts.join(', ')}`;
}

// ── Messages (au client, en français, sans nom de société) ──

export const MESSAGES_MENSUALISATION = {
  droit_requis: 'Vos droits ne permettent pas de mensualiser un contrat.',
  // Offre
  non_ouvert: "Le paiement en plusieurs fois n'est pas proposé pour le moment.",
  offre_fermee: "Le paiement en plusieurs fois n'est plus proposé cette année. Contactez-nous pour en parler.",
  contrat_inactif: "Votre contrat d'entretien n'est plus en cours : le paiement en plusieurs fois n'est pas possible. Contactez-nous.",
  montant_absent: "Nous ne pouvons pas calculer vos mensualités pour ce contrat. Contactez-nous.",
  sous_le_minimum: "Le montant de votre contrat est trop faible pour être réglé en plusieurs fois. Contactez-nous.",
  deja_facture: "Votre entretien de cette année est déjà facturé : le paiement en plusieurs fois n'est plus possible. Contactez-nous.",
  email_manquant: "Nous n'avons pas d'adresse e-mail pour votre dossier. Contactez-nous pour la renseigner.",
  deja_mensualise: "Vous avez déjà choisi de régler votre entretien en plusieurs fois.",
  // Calcul de l'échéancier
  total_invalide: "Le montant de votre contrat est invalide. Contactez-nous.",
  date_invalide: "Une date de votre échéancier est invalide. Contactez-nous.",
  hors_annee: "Cette date ne correspond pas à l'année de votre contrat. Contactez-nous.",
  montant_trop_faible: "Le montant de votre contrat est trop faible pour être réparti sur les mois restants. Contactez-nous.",
  // Edge
  invalid_token: "Ce lien n'est pas valide. Vérifiez que vous avez copié l'adresse en entier ou contactez-nous.",
  signature_mismatch: "La vérification de l'envoi a échoué. Réessayez, ou contactez-nous si le problème continue.",
  token_expired: "Ce lien a expiré. Contactez-nous pour en recevoir un nouveau.",
  secret_non_configure: "Le paiement en plusieurs fois n'est pas encore disponible. Contactez-nous.",
  too_many_requests: "Trop de demandes en peu de temps. Patientez quelques instants puis réessayez.",
  action_inconnue: "Cette demande n'est pas reconnue. Rechargez la page puis réessayez.",
  nom_requis: "Merci d'indiquer votre nom pour valider votre accord.",
  accord_requis: "Merci de cocher la case pour confirmer votre accord.",
  offre_modifiee: "L'offre a changé depuis votre dernière visite. Rechargez la page pour la relire avant de valider.",
  stripe_indisponible: "Le service de prélèvement ne répond pas pour le moment. Réessayez dans quelques minutes.",
  mandat_incomplet: "Votre autorisation de prélèvement n'a pas été terminée. Vous pouvez recommencer depuis cette page.",
  mandat_en_cours: "Votre autorisation de prélèvement est en cours de validation. Vous recevrez un e-mail de confirmation dès qu'elle est faite.",
  erreur_interne: "Une erreur est survenue de notre côté. Réessayez dans quelques instants ou contactez-nous.",
  contrat_indisponible: 'Le contrat de mensualisation n’est pas encore disponible.',
};

// ── Page publique : ce que le client voit ──

/**
 * Mandat signé mais pas encore validé par Stripe (état public `mise_en_place`) : jamais « C'est noté ».
 * Le titre et le texte se lisent à la suite.
 */
export const MESSAGE_MISE_EN_PLACE = {
  titre: 'Votre mandat est bien signé.',
  texte: "La programmation de vos prélèvements est en cours ; vous recevrez un e-mail de confirmation dès qu'elle est faite. Si vous ne recevez rien sous 48 h, contactez-nous.",
};

const formatMontantPage = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const formatDatePage = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });

const LIBELLES_ETAT_PAGE = {
  prevue: 'à venir',
  soumise: 'à venir',
  confirmee: 'prélevée',
  versee: 'prélevée',
  echouee: 'en échec',
  rejetee: 'en échec',
  annulee: 'annulée',
  reglee_hors_prelevement: 'réglée autrement',
};

function libelleDatePage(date) {
  const { a, m, j } = lireDate(date);
  return formatDatePage.format(new Date(Date.UTC(a, m - 1, j)));
}


/** 1..12 → nom du mois en minuscules ; tout autre valeur → null. */
export function libelleMois(n) {
  return Number.isInteger(n) && n >= 1 && n <= 12 ? MOIS[n - 1] : null;
}

/** Nombre d'échéances, montant courant (rang 2 s'il existe, sinon rang 1), première échéance et si elle diffère. */
export function resumeMontants(echeances) {
  const liste = Array.isArray(echeances) ? echeances : [];
  const premiereCentimes = liste[0]?.montant_centimes ?? 0;
  const courantCentimes = liste[1]?.montant_centimes ?? premiereCentimes;
  return { nombre: liste.length, courantCentimes, premiereCentimes, premiereDiffere: liste.length > 1 && premiereCentimes !== courantCentimes };
}

/** Phrase de prix de la page : « 15,83 € par mois » et son détail, ou le montant seul pour un prélèvement unique. */
export function phraseMontant({ totalCentimes, echeances }) {
  const { nombre, courantCentimes } = resumeMontants(echeances);
  const montant = (c) => formatMontantPage.format(c / 100);
  if (nombre > 1) {
    return { titre: `${montant(courantCentimes)} par mois`, sousTitre: `${montant(totalCentimes)} par an · ${nombre} prélèvements · sans frais` };
  }
  return { titre: montant(courantCentimes), sousTitre: 'en 1 prélèvement · sans frais' };
}

/**
 * Phrase de la case d'accord : « J’accepte de régler mon entretien 2027 par prélèvements, selon l’échéancier ci-dessus. »,
 * au singulier pour une échéance unique (« par prélèvement, selon l’échéance ci-dessus »).
 */
export function phraseAccord(annee, nombre) {
  return Number(nombre) > 1
    ? `J’accepte de régler mon entretien ${annee} par prélèvements, selon l’échéancier ci-dessus.`
    : `J’accepte de régler mon entretien ${annee} par prélèvement, selon l’échéance ci-dessus.`;
}

/** « de mars », « d’avril » : préposition élidée devant un mois. */
function deMois(mois) {
  return `${/^[aeiouyhâéèêîôû]/i.test(mois) ? 'd’' : 'de '}${mois}`;
}

/**
 * Échéancier en deux lignes « libellé / montant » quand il compte plus de 3 échéances : la première
 * (« Vers le 12 janvier » si sa date est estimée, sinon « Le 12 janvier »), puis « Le 10 de chaque mois, de février
 * à décembre ». Seulement si les échéances 2 à N tombent le même jour de mois consécutifs, pour le même montant ;
 * sinon null (la page montre la liste complète).
 */
export function resumeEcheancier(echeances, { estimee = false } = {}) {
  const liste = Array.isArray(echeances) ? echeances : [];
  if (liste.length <= 3) return null;
  const suite = liste.slice(1);
  const dates = suite.map((e) => lireDate(e.date));
  const { j } = dates[0];
  const reguliere = dates.every((d, i) => d.j === j && (i === 0 || d.a * 12 + d.m === dates[i - 1].a * 12 + dates[i - 1].m + 1))
    && suite.every((e) => e.montant_centimes === suite[0].montant_centimes);
  if (!reguliere) return null;
  const montant = (c) => formatMontantPage.format(c / 100);
  return [
    { libelle: `${estimee ? 'Vers le' : 'Le'} ${libelleDatePage(liste[0].date)}`, valeur: montant(liste[0].montant_centimes) },
    {
      libelle: `Le ${j === 1 ? '1er' : j} de chaque mois, ${deMois(MOIS[dates[0].m - 1])} à ${MOIS[dates[dates.length - 1].m - 1]}`,
      valeur: montant(suite[0].montant_centimes),
    },
  ];
}

/** `montantCentimes` : montant annuel à montrer (celui convenu, sur le suivi) ; absent → celui du contrat. */
function lignesDuContrat(contrat, montantCentimes = contrat?.montant_annuel_centimes) {
  const mois = libelleMois(contrat?.mois_visite);
  const equipements = Array.isArray(contrat?.equipements) ? contrat.equipements : [];
  const montant = Number.isInteger(montantCentimes) && montantCentimes > 0
    ? formatMontantPage.format(montantCentimes / 100) : '';
  return [
    { libelle: 'Contrat', valeur: contrat?.numero || '' },
    { libelle: 'Équipements', valeur: equipements.join(', ') },
    { libelle: 'Visite annuelle', valeur: mois || '' },
    { libelle: 'Montant annuel', valeur: montant },
  ].filter((l) => l.valeur);
}

function etapesDuSuivi({ contrat, mensualisation, echeances }) {
  const premiere = echeances[0] ? libelleDatePage(echeances[0].date) : '';
  const jour = Number.isInteger(mensualisation?.jour_prelevement) ? mensualisation.jour_prelevement
    : (echeances[1] ? lireDate(echeances[1].date).j : null);
  const mois = libelleMois(contrat?.mois_visite);
  const visite = mois ? ` ${deMois(mois)}` : '';
  let prelevements = '';
  if (echeances.length > 1) {
    prelevements = `Premier prélèvement le ${premiere}${jour ? `, puis le ${jour === 1 ? '1er' : jour} de chaque mois` : ''}.`;
  } else if (echeances.length === 1) {
    prelevements = `Prélèvement le ${premiere}.`;
  }
  return [
    'Vous recevez un e-mail avec votre contrat de mensualisation.',
    prelevements,
    `Nous vous contactons pour fixer la date de votre visite${visite}.`,
  ].filter(Boolean);
}

/**
 * Ce que la page /mensualisation/:token montre pour une réponse de l'edge.
 * `ecran` : 'offre' | 'en_attente_mandat' | 'mise_en_place' | 'suivi' | 'message'. `boutonOuvert` : vrai sur l'offre seulement ;
 * la page y ajoute ce que le client a saisi (nom, case cochée). Les écrans `offre` et `suivi` rendent aussi
 * `annee`, `montant`, `lignesContrat`, `prestations`, `resumeEcheancier` (null : liste seule) et `echeancierDeplie`
 * (liste complète ouverte d'emblée) ; `offre` rend `titre` ; `suivi` rend en plus `etapes` et `contratTelechargeable`.
 */
export function vueDeLaPage(reponse) {
  const vide = (ecran) => ({ ecran, lignesEcheancier: [], boutonOuvert: false });
  const etat = reponse?.etat;
  const prestations = Array.isArray(reponse?.prestations) ? reponse.prestations : [];

  if (etat === 'offre' && Array.isArray(reponse.offre?.echeances)) {
    const { echeances, estimee, annee } = reponse.offre;
    return {
      ecran: 'offre',
      boutonOuvert: true,
      annee,
      titre: `Votre entretien ${annee}, réglé ${echeances.length > 1 ? 'en plusieurs fois' : 'par prélèvement'}`,
      montant: phraseMontant({ totalCentimes: reponse.offre.montant_annuel_centimes, echeances }),
      resumeEcheancier: resumeEcheancier(echeances, { estimee: estimee === true }),
      echeancierDeplie: false,
      lignesContrat: lignesDuContrat(reponse.contrat),
      prestations,
      contratTelechargeable: false,
      lignesEcheancier: echeances.map((e, i) => ({
        libelleDate: `${estimee && i === 0 ? 'vers le ' : ''}${libelleDatePage(e.date)}`,
        libelleMontant: formatMontantPage.format(e.montant_centimes / 100),
        libelleEtat: '',
      })),
    };
  }
  if (etat === 'en_attente_mandat') return vide('en_attente_mandat');
  // Mandat signé, prélèvements pas encore programmés : aucun échéancier présenté comme acquis.
  if (etat === 'mise_en_place') return vide('mise_en_place');
  if (['active', 'en_defaut', 'terminee'].includes(etat) && Array.isArray(reponse.mensualisation?.echeances)) {
    const echeances = reponse.mensualisation.echeances;
    const total = reponse.mensualisation.montant_annuel_centimes;
    // L'année enregistrée à l'adhésion ; à défaut (ancienne réponse de l'edge), celle de la première échéance.
    const anneeEcheance = echeances[0] ? lireDate(echeances[0].date).a : null;
    const annee = Number.isInteger(reponse.mensualisation.annee) ? reponse.mensualisation.annee : anneeEcheance;
    return {
      ecran: 'suivi',
      boutonOuvert: false,
      annee: Number.isInteger(annee) ? annee : null,
      montant: phraseMontant({ totalCentimes: total, echeances }),
      resumeEcheancier: resumeEcheancier(echeances),
      // Dès qu'une échéance n'est plus « à venir », le client voit d'emblée où en est chacune.
      echeancierDeplie: echeances.some((e) => !['prevue', 'soumise'].includes(e.etat)),
      // Le montant convenu à l'adhésion, pas celui (peut-être modifié depuis) du contrat.
      lignesContrat: lignesDuContrat(reponse.contrat, total),
      prestations,
      etapes: etapesDuSuivi({ contrat: reponse.contrat, mensualisation: reponse.mensualisation, echeances }),
      contratTelechargeable: true,
      lignesEcheancier: reponse.mensualisation.echeances.map((e) => ({
        libelleDate: libelleDatePage(e.date),
        libelleMontant: formatMontantPage.format(e.montant_centimes / 100),
        libelleEtat: LIBELLES_ETAT_PAGE[e.etat] || '',
      })),
    };
  }
  return vide('message');
}

/**
 * Adresse que la page peut suivre pour la signature du mandat (session Checkout) : https, et stripe.com ou l'un de
 * ses sous-domaines (checkout.stripe.com). Tout le reste est refusé.
 */
export function urlParcoursSure(url) {
  if (typeof url !== 'string') return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && (u.hostname === 'stripe.com' || u.hostname.endsWith('.stripe.com'));
}

// ── Connexion Stripe (réglages du bureau) ──
// settings.stripe = { enabled, mode: 'test' | 'live', payment_method_configuration, secrets_mode, webhook_secret_mode }.
// Les secrets (clé restreinte, secret du webhook) vont au coffre de l'organisation, jamais dans settings, et ne sont
// jamais relus : `secrets_mode` (non secret, ignoré des edges) retient le mode de la dernière clé restreinte
// enregistrée, `webhook_secret_mode` le mode enregistré au moment où le secret du webhook l'a été.
// Textes affichés tels quels à l'écran : apostrophes typographiques.

const MODES_STRIPE = ['test', 'live'];
const CLE_RESTREINTE = /^rk_(test|live)_[A-Za-z0-9]{10,}$/;
const NOM_MODE = { test: 'essai', live: 'réel' };

/** Mode d'une clé restreinte valide (`test` | `live`), sinon null. */
export function modeDeLaCle(cle) {
  const m = typeof cle === 'string' ? CLE_RESTREINTE.exec(cle) : null;
  return m ? m[1] : null;
}

/**
 * Clé saisie dans le bureau : clé restreinte (rk_) du mode choisi seulement. Une clé secrète (sk_) est refusée.
 * @param {unknown} cle
 * @param {'test'|'live'} mode
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function cleRestreinteAdmise(cle, mode) {
  if (typeof cle === 'string' && /^sk_/.test(cle)) {
    return { ok: false, message: 'Collez une clé restreinte (rk_…), jamais la clé secrète du compte.' };
  }
  const modeCle = modeDeLaCle(cle);
  if (!modeCle) return { ok: false, message: 'Cette valeur n’est pas une clé restreinte Stripe (elle commence par rk_test_ ou rk_live_).' };
  if (modeCle === 'test' && mode !== 'test') {
    return { ok: false, message: 'Cette clé est une clé d’essai : choisissez le mode Essai ou collez la clé du compte réel.' };
  }
  if (modeCle === 'live' && mode !== 'live') {
    return { ok: false, message: 'Cette clé est une clé du compte réel : choisissez le mode Réel ou collez la clé d’essai.' };
  }
  return { ok: true };
}

/**
 * Secret de signature du point de réception (webhook) saisi dans le bureau.
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function secretWebhookAdmis(valeur) {
  return typeof valeur === 'string' && /^whsec_[A-Za-z0-9]{10,}$/.test(valeur)
    ? { ok: true }
    : { ok: false, message: 'Le secret du webhook commence par whsec_.' };
}

/** Refus d'activer le mode réel tant que des adhésions d'essai sont en cours (I8 de la revue finale). */
export const MESSAGE_ADHESIONS_ESSAI = 'Des adhésions d’essai existent encore : retirez-les avant de passer en mode réel.';

/**
 * Valide le bloc « Connexion Stripe » des réglages. `secretsPresents` : la clé restreinte et le secret du webhook sont
 * enregistrés au coffre (état lu, jamais la valeur) ; `secrets_mode` : mode de la clé restreinte enregistrée ;
 * `webhook_secret_mode` : mode enregistré quand le secret du webhook l'a été ; `adhesionsEssai` : nombre de
 * mensualisations d'essai en cours (en attente, actives ou en défaut) de l'organisation, null si inconnu. On peut
 * toujours couper ; on n'allume qu'avec la configuration et les deux secrets du mode choisi, et en réel, sans adhésion
 * d'essai en cours (dans le doute, refusé).
 * @returns {{ ok: boolean, erreurs: Record<string, string> }}
 */
export function validerConnexionStripe({
  mode, payment_method_configuration, enabled, secretsPresents, secrets_mode, webhook_secret_mode, adhesionsEssai,
} = {}) {
  const erreurs = {};
  if (!MODES_STRIPE.includes(mode)) erreurs.mode = 'Choisissez le mode Essai ou Réel.';
  const pmc = typeof payment_method_configuration === 'string' ? payment_method_configuration : '';
  if (!(pmc === '' && enabled !== true) && !/^pmc_[A-Za-z0-9]+$/.test(pmc)) {
    erreurs.payment_method_configuration = 'L’identifiant de la configuration commence par pmc_.';
  }
  if (enabled === true) {
    if (secretsPresents !== true) {
      erreurs.enabled = 'Enregistrez d’abord la clé restreinte et le secret du webhook.';
    } else if (!MODES_STRIPE.includes(secrets_mode)) {
      erreurs.enabled = 'Le mode des clés enregistrées est inconnu : enregistrez à nouveau la clé restreinte du mode choisi.';
    } else if (secrets_mode !== mode) {
      erreurs.enabled = `Les clés enregistrées sont celles du mode ${NOM_MODE[secrets_mode]} : enregistrez les clés du mode choisi.`;
    } else if (!MODES_STRIPE.includes(webhook_secret_mode)) {
      erreurs.enabled = 'Le mode du secret du webhook est inconnu : enregistrez à nouveau le secret du webhook du mode choisi.';
    } else if (webhook_secret_mode !== mode) {
      erreurs.enabled = `Le secret du webhook enregistré est celui du mode ${NOM_MODE[webhook_secret_mode]} : enregistrez le secret du webhook du mode choisi.`;
    } else if (mode === 'live') {
      const n = adhesionsEssai;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) erreurs.enabled = 'Adhésions d’essai non vérifiées : réessayez dans un instant.';
      else if (n > 0) erreurs.enabled = MESSAGE_ADHESIONS_ESSAI;
    }
  }
  return { ok: Object.keys(erreurs).length === 0, erreurs };
}

/**
 * Formulaire des réglages après un changement de mode : les prélèvements sont coupés (à rallumer exprès) et
 * l'identifiant de la configuration de moyens de paiement est effacé (chaque mode a la sienne). Même mode ⇒ inchangé.
 */
export function changerModeStripe(form, mode) {
  if (form?.stripe_mode === mode) return form;
  return { ...form, stripe_mode: mode, stripe_enabled: false, stripe_pmc: '' };
}
