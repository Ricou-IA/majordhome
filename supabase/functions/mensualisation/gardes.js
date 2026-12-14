// supabase/functions/mensualisation/gardes.js
// Règles pures de l'edge `mensualisation` (testées par node : scripts/mensualisation-edge.test.mjs).
// Les règles métier partagées avec l'écran sont dans _shared/mensualisation.js (copie de src/lib).
import { MESSAGES_MENSUALISATION, urlParcoursSure, reglagesMensualisation, enCentimes } from '../_shared/mensualisation.js';

export const NOM_MAX = 120;
const EMPREINTE_RE = /^[0-9a-f]{64}$/;

/** États que la page connaît. Tout autre état devient `ferme`. */
const ETATS_PAGE = ['offre', 'en_attente_mandat', 'mise_en_place', 'active', 'en_defaut', 'resiliee', 'terminee', 'ferme'];
/** États où la page montre l'échéancier enregistré. */
export const ETATS_SUIVI = ['active', 'en_defaut', 'terminee', 'resiliee'];

/**
 * Mandat signé sur la session Stripe mais pas encore validé (SetupIntent `processing`, noté sur la ligne encore en
 * attente de mandat) : rien n'est encore programmé, la page ne le présente jamais comme fait.
 */
export const MISE_EN_PLACE = 'mise_en_place';

/** Codes de RPC montrés au client tels quels ; les autres sont des erreurs internes. */
const CODES_RPC_PUBLICS = ['nom_requis', 'deja_mensualise', 'contrat_inactif', 'offre_modifiee'];

const texte = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const entier = (v) => (Number.isInteger(Number(v)) ? Number(v) : 0);
/** Mois de la visite annuelle (colonne ajoutée plus tard : absente ⇒ null) : entier 1..12, sinon null. */
const moisVisite = (v) => (Number.isInteger(v) && v >= 1 && v <= 12 ? v : null);

/**
 * Saisie du client pour `accept`. Le montant, l'année et l'échéancier ne viennent jamais d'ici.
 * @param {{ nom?: unknown, accord?: unknown, empreinte?: unknown } | null | undefined} corps
 * @returns {{ ok: true, valeur: { nom: string, empreinte: string } } | { ok: false, code: string }}
 */
export function validerAccept(corps) {
  const nom = typeof corps?.nom === 'string' ? corps.nom.trim() : '';
  if (!nom || nom.length > NOM_MAX) return { ok: false, code: 'nom_requis' };
  if (corps.accord !== true) return { ok: false, code: 'accord_requis' };
  if (typeof corps.empreinte !== 'string' || !EMPREINTE_RE.test(corps.empreinte)) return { ok: false, code: 'offre_modifiee' };
  return { ok: true, valeur: { nom, empreinte: corps.empreinte } };
}

/**
 * Où en est le contrat, vu de la page, d'après sa mensualisation de l'année (`mensualisation_contexte`).
 * Absente ou abandonnée ⇒ offre. En attente de mandat : SetupIntent noté ⇒ mise_en_place ; session Stripe valable
 * (adresse sûre, non expirée) ⇒ reprise ; sinon ⇒ offre (un nouvel accord abandonne l'ancienne session). Active, en
 * défaut, terminée, résiliée ⇒ l'état.
 * @returns {{ etat: string, reprise_url?: string }}
 */
export function etatPublic(contexte, maintenant = new Date()) {
  const m = contexte?.mensualisation;
  if (!m || typeof m !== 'object') return { etat: 'offre' };
  if (m.etat === 'en_attente_mandat') {
    if (texte(m.stripe_setup_intent_id)) return { etat: MISE_EN_PLACE };
    const expire = Date.parse(String(m.stripe_session_expires_at ?? ''));
    if (urlParcoursSure(m.stripe_session_url) && Number.isFinite(expire) && expire > maintenant.getTime()) {
      return { etat: 'en_attente_mandat', reprise_url: m.stripe_session_url };
    }
    return { etat: 'offre' };
  }
  if (ETATS_SUIVI.includes(m.etat)) return { etat: m.etat };
  return { etat: 'offre' };
}

/**
 * Faut-il rejouer finaliser (idempotente) avant de répondre à la page ? Oui si une session Stripe est liée à une ligne
 * en attente de mandat (signée sans que le webhook soit arrivé, ou validation en cours), ou si une ligne active ou
 * en défaut n'a pas encore envoyé sa confirmation. Une fois par requête.
 * @returns {boolean}
 */
export function finaliserARejouer(contexte) {
  const m = contexte?.mensualisation;
  if (!m || typeof m !== 'object') return false;
  if (m.etat === 'en_attente_mandat') return Boolean(texte(m.stripe_session_id));
  if (m.etat === 'active' || m.etat === 'en_defaut') return !texte(m.confirmation_sent_at);
  return false;
}

/**
 * Réponse de la page, construite champ par champ depuis une liste FERMÉE : jamais l'adresse, le téléphone ni le
 * nom de famille du client, jamais un identifiant Stripe (`stripe_*`), jamais l'accord enregistré.
 * @param {object} contexte retour de `mensualisation_contexte`
 * @param {{ etat: string, code_fermeture?: string, reprise_url?: string,
 *   offre?: { annee: number, totalCentimes: number, echeances: Array<{ rang: number, date: string, montantCentimes: number }>,
 *             texteEngagement: string, empreinte: string } }} calcul
 */
export function reponsePublique(contexte, calcul) {
  const s = contexte?.settings && typeof contexte.settings === 'object' ? contexte.settings : {};
  const reglages = reglagesMensualisation(s);
  let etat = ETATS_PAGE.includes(calcul?.etat) ? calcul.etat : 'ferme';
  const offre = calcul?.offre;
  const m = contexte?.mensualisation;
  if ((etat === 'offre' && !offre) || ((ETATS_SUIVI.includes(etat) || etat === MISE_EN_PLACE) && !m)) etat = 'ferme';

  const sortie = {
    marque: { nom: texte(s.brand_name), logo: texte(s.logo_url), couleur: texte(s.accent_color), telephone: texte(s.phone) },
    prenom: texte(contexte?.client?.first_name),
    contrat: {
      numero: texte(contexte?.contrat?.contract_number),
      equipements: Array.isArray(contexte?.equipements) ? contexte.equipements.map(texte).filter(Boolean) : [],
      mois_visite: moisVisite(contexte?.contrat?.maintenance_month),
      montant_annuel_centimes: enCentimes(contexte?.contrat?.amount),
    },
    prestations: reglages.prestations,
    etat,
  };
  if (etat === 'ferme') {
    const code = calcul?.etat === 'ferme' ? texte(calcul.code_fermeture) : null;
    sortie.code_fermeture = code && MESSAGES_MENSUALISATION[code] ? code : 'non_ouvert';
  }
  if (etat === 'offre') {
    sortie.offre = {
      annee: entier(offre.annee),
      montant_annuel_centimes: entier(offre.totalCentimes),
      echeances: (offre.echeances || []).map((e) => ({ rang: entier(e.rang), date: String(e.date), montant_centimes: entier(e.montantCentimes) })),
      texte_engagement: String(offre.texteEngagement ?? ''),
      empreinte: String(offre.empreinte ?? ''),
      estimee: true,
    };
  }
  if (ETATS_SUIVI.includes(etat)) {
    sortie.mensualisation = {
      annee: Number.isInteger(m.annee) ? m.annee : null,
      echeances: (Array.isArray(m.echeances) ? m.echeances : []).map((e) => ({
        rang: entier(e.rang), date: String(e.date_prevue), montant_centimes: entier(e.montant_centimes), etat: String(e.etat),
      })),
      montant_annuel_centimes: entier(m.montant_annuel_centimes),
      jour_prelevement: Number.isInteger(m.jour_prelevement) && m.jour_prelevement >= 1 && m.jour_prelevement <= 28
        ? m.jour_prelevement : reglages.jourPrelevement,
    };
  }
  if (etat === 'en_attente_mandat' && urlParcoursSure(calcul?.reprise_url)) sortie.reprise_url = calcul.reprise_url;
  return sortie;
}

/**
 * Code de refus d'une RPC tel que le client peut le lire ; les codes de forme ou d'état internes ⇒ erreur_interne.
 * `deja_resiliee` (mensualisation résiliée la même année : pas de nouvelle adhésion) ⇒ le message « déjà mensualisé ».
 */
export function codePublicRpc(code) {
  if (code === 'deja_resiliee') return 'deja_mensualise';
  return CODES_RPC_PUBLICS.includes(code) ? code : 'erreur_interne';
}

/** Code de refus → statut HTTP. */
export function statutDuRefus(code) {
  if (['offre_modifiee', 'deja_mensualise', 'mandat_incomplet', 'contrat_indisponible'].includes(code)) return 409;
  if (code === 'too_many_requests') return 429;
  if (code === 'stripe_indisponible') return 502;
  if (code === 'erreur_interne' || code === 'secret_non_configure') return 500;
  return 400;
}

const formatParis = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/**
 * Fin du jour de Paris (23:59:59, heure de Paris) d'une date AAAA-MM-JJ, en secondes depuis l'époque.
 * @returns {number | null} null si la date est illisible
 */
export function finDuJourParis(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [a, m, j] = date.split('-').map(Number);
  const utc = Date.UTC(a, m - 1, j, 23, 59, 59);
  if (!Number.isFinite(utc)) return null;
  const p = Object.fromEntries(formatParis.formatToParts(new Date(utc)).map((x) => [x.type, x.value]));
  const vuDeParis = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.floor((utc - (vuDeParis - utc)) / 1000);
}
