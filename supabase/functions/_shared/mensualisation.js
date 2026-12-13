// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/mensualisation.js — ne pas éditer.
// src/lib/mensualisation.js
// ============================================================================
// Règles PURES de la mensualisation du contrat d'entretien (prélèvement mensuel
// par GoCardless). Aucune dépendance, aucun import : ce fichier est copié tel
// quel vers supabase/functions/_shared/ (scripts/sync-tournee-engine.mjs).
// Spec : docs/superpowers/specs/2026-12-12-mensualisation-entretien-gocardless-design.md
//
// Montants : TOUS en centimes entiers. Seule enCentimes() convertit des euros.
// Dates : chaînes 'AAAA-MM-JJ'. « Aujourd'hui » est toujours le jour de Paris.
// ============================================================================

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

// ── Réglages ──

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
      ? Math.floor(delai)
      : DELAI_PREMIER_PRELEVEMENT_DEFAUT,
    montantAnnuelMinimumCentimes: enCentimes(m.montant_annuel_minimum),
    texteEngagement: texte,
    dateLimiteAdhesion: limite,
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
  if (!Number.isInteger(delai) || delai < 0) erreurs.delai_premier_prelevement_jours = 'Un nombre entier de jours, 0 ou plus.';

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
export function offreOuverte({ reglages, gocardlessActif, contrat, mensualisationVivante, entretienFactureCetteAnnee, clientEmail, aujourdhui }) {
  const refus = (code) => ({ ok: false, code });
  if (reglages?.enabled !== true || gocardlessActif !== true) return refus('non_ouvert');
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

// ── Événements GoCardless et états d'échéance ──

const EFFETS = {
  'billing_requests/fulfilled': { cible: 'finaliser' },
  'payments/submitted': { cible: 'echeance', etat: 'soumise' },
  'payments/confirmed': { cible: 'echeance', etat: 'confirmee' },
  'payments/paid_out': { cible: 'echeance', etat: 'versee' },
  'payments/failed': { cible: 'echeance', etat: 'echouee' },
  'payments/charged_back': { cible: 'echeance', etat: 'rejetee' },
  'payments/cancelled': { cible: 'echeance', etat: 'annulee' },
  'mandates/cancelled': { cible: 'mensualisation', etat: 'resiliee' },
  'mandates/failed': { cible: 'mensualisation', etat: 'resiliee' },
  'mandates/expired': { cible: 'mensualisation', etat: 'resiliee' },
  'subscriptions/cancelled': { cible: 'aucun' },
  'subscriptions/finished': { cible: 'aucun' },
  'instalment_schedules/created': { cible: 'rattacher' },
  'instalment_schedules/creation_failed': { cible: 'mensualisation', etat: 'en_defaut' },
  'instalment_schedules/errored': { cible: 'mensualisation', etat: 'en_defaut' },
  'instalment_schedules/cancelled': { cible: 'mensualisation', etat: 'resiliee' },
};

/** Effet d'un événement GoCardless (cahier § 6). Inconnu → aucun. */
export function effetEvenement(evenement) {
  const effet = EFFETS[`${evenement?.resource_type}/${evenement?.action}`];
  return effet ? { ...effet } : { cible: 'aucun' };
}

// ⚠️ Recopiée telle quelle dans la base : majordhome.mensualisation_transition_permise
// (supabase/migrations/20261217_1_mensualisation.sql), vérifiée par scripts/migration-rehearsal/assert-mensualisation.sql.
// Les deux tables doivent rester identiques : toute modification ici exige une migration qui la reporte.
const TRANSITIONS = {
  prevue: ['soumise', 'confirmee', 'versee', 'echouee', 'annulee'],
  soumise: ['confirmee', 'versee', 'echouee', 'annulee'],
  // Un échec tardif (payments/failed après confirmed, voire après paid_out) est possible : jamais perdu.
  confirmee: ['versee', 'rejetee', 'echouee'],
  // Une contestation (charged_back) arrive normalement APRÈS le versement.
  echouee: ['soumise', 'confirmee', 'reglee_hors_prelevement'],
  rejetee: ['reglee_hors_prelevement'],
  annulee: [],
  versee: ['rejetee', 'echouee'],
  reglee_hors_prelevement: [],
};

/**
 * Jamais de recul vers un état « à venir » : `reglee_hors_prelevement` et `annulee` sont finales ; `versee` n'accepte que
 * `rejetee` (contestation après versement) et `echouee` (échec tardif signalé par GoCardless).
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

// ── Messages (au client, en français, sans nom de société) ──

export const MESSAGES_MENSUALISATION = {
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
  gocardless_indisponible: "Le service de prélèvement ne répond pas pour le moment. Réessayez dans quelques minutes.",
  mandat_incomplet: "Votre autorisation de prélèvement n'a pas été terminée. Vous pouvez recommencer depuis cette page.",
  echeancier_refuse: "Votre mandat est bien signé, mais nous n'avons pas pu programmer vos prélèvements. Nous vous recontactons très vite.",
  erreur_interne: "Une erreur est survenue de notre côté. Réessayez dans quelques instants ou contactez-nous.",
};

// ── Page publique : ce que le client voit ──

/**
 * Mandat signé mais échéancier pas encore créé chez GoCardless (état public `mise_en_place`) : jamais « C'est noté ».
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

/**
 * Ce que la page /mensualisation/:token montre pour une réponse de l'edge.
 * `ecran` : 'offre' | 'en_attente_mandat' | 'mise_en_place' | 'suivi' | 'message'. `boutonOuvert` : vrai sur l'offre seulement ;
 * la page y ajoute ce que le client a saisi (nom, case cochée).
 */
export function vueDeLaPage(reponse) {
  const vide = (ecran) => ({ ecran, lignesEcheancier: [], boutonOuvert: false });
  const etat = reponse?.etat;

  if (etat === 'offre' && Array.isArray(reponse.offre?.echeances)) {
    const { echeances, estimee } = reponse.offre;
    return {
      ecran: 'offre',
      boutonOuvert: true,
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
    return {
      ecran: 'suivi',
      boutonOuvert: false,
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
 * Adresse que la page peut suivre pour la signature du mandat : https, et gocardless.com ou l'un de ses
 * sous-domaines (pay.gocardless.com, pay-sandbox.gocardless.com). Tout le reste est refusé.
 */
export function urlParcoursSure(url) {
  if (typeof url !== 'string') return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && (u.hostname === 'gocardless.com' || u.hostname.endsWith('.gocardless.com'));
}
