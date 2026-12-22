// src/lib/abonnement.js
// ============================================================================
// Abonnement d'une entreprise à Arpet : ce que l'écran DIT de l'état rendu par la base
// (public.abonnement_etat, migration 20270101_1). La règle d'accès vit en base, jamais ici.
// Module PUR, testé par scripts/abonnement.test.mjs.
// ============================================================================

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const CONSERVEES = 'Vos données sont conservées. Abonnez-vous pour continuer.';
const REFUS = 'Votre paiement n’a pas abouti. Mettez à jour votre moyen de paiement.';
const HORS_ABONNEMENT = ['client', 'test', 'ouvert'];

export const ADRESSE_ARPET = 'contact@arpet.ai';

/** `2027-03-01` → « 1er mars » ; vide si la date manque. */
export function jourMois(iso) {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m || !MOIS[Number(m[1]) - 1]) return '';
  const jour = Number(m[2]);
  return `${jour === 1 ? '1er' : jour} ${MOIS[Number(m[1]) - 1]}`;
}

/** 4900 → « 49 € » ; 4950 → « 49,50 € ». */
export function euros(centimes) {
  const entier = centimes % 100 === 0;
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: entier ? 0 : 2 }).format(centimes / 100);
}

/** L'écran se ferme sur un refus explicite de la base ; état inconnu (chargement, panne) ⇒ ouvert. */
export const accesFerme = (etat) => etat?.acces === false;

/** L'entreprise passe-t-elle par l'abonnement en ligne ? (cliente hors Stripe, test : non) */
export const abonnementConcerne = (etat) => !!etat && !HORS_ABONNEMENT.includes(etat.etat);

/** Ce que l'administrateur peut faire : s'abonner, gérer son abonnement, ou rien. */
export function actionAbonnement(etat) {
  if (!abonnementConcerne(etat)) return null;
  return ['abonne', 'paiement_refuse'].includes(etat.etat) ? 'gerer' : 'souscrire';
}

/**
 * Bandeau de l'administrateur : sept derniers jours du mois offert, ou paiement refusé.
 * @returns {{ texte: string, action: 'souscrire'|'gerer', bouton: string }|null}
 */
export function bandeauAbonnement(etat, isOrgAdmin) {
  if (!isOrgAdmin || etat?.en_service !== true || accesFerme(etat)) return null;
  if (etat.etat === 'essai' && etat.jours_restants <= 7) {
    return { texte: `Votre mois offert se termine le ${jourMois(etat.dernier_jour)}.`, action: 'souscrire', bouton: 'S’abonner' };
  }
  if (etat.etat === 'paiement_refuse') return { texte: REFUS, action: 'gerer', bouton: 'Mettre à jour' };
  return null;
}

/** Textes de l'écran fermé. `action` null : ce membre ne peut pas rouvrir l'accès lui-même. */
export function ecranFerme(etat, isOrgAdmin) {
  if (!isOrgAdmin) {
    return { titre: 'L’accès de votre entreprise est fermé', texte: 'Demandez à votre administrateur de l’ouvrir.', action: null };
  }
  if (etat?.etat === 'paiement_refuse') return { titre: 'Votre accès est fermé', texte: REFUS, action: 'gerer' };
  const titre = etat?.etat === 'resilie' ? 'Votre abonnement est terminé' : 'Votre mois offert est terminé';
  return { titre, texte: CONSERVEES, action: 'souscrire' };
}

/** État affiché en tête de la page Abonnement. */
export function resumeAbonnement(etat) {
  switch (etat?.etat) {
    case 'essai':
      return { statut: 'Mois offert', ton: 'info', texte: `Votre mois offert se termine le ${jourMois(etat.dernier_jour)}.` };
    case 'termine':
      return { statut: 'Terminé', ton: 'attente', texte: 'Votre mois offert est terminé.' };
    case 'resilie':
      return { statut: 'Terminé', ton: 'attente', texte: 'Votre abonnement est terminé.' };
    case 'paiement_refuse':
      return {
        statut: 'Paiement refusé',
        ton: 'alerte',
        texte: etat.fermeture_le && etat.acces ? `${REFUS} Sans paiement, l’accès ferme le ${jourMois(etat.fermeture_le)}.` : REFUS,
      };
    case 'abonne':
      if (etat.fin_abonnement) return { statut: 'Résilié', ton: 'attente', texte: `Votre accès reste ouvert jusqu’au ${jourMois(etat.fin_abonnement)}.` };
      return {
        statut: 'Actif',
        ton: 'ok',
        texte: etat.prochain_paiement ? `Prochain paiement le ${jourMois(etat.prochain_paiement)}.` : 'Votre abonnement est actif.',
      };
    default:
      return { statut: 'Ouvert', ton: 'neutre', texte: 'Votre entreprise n’a pas d’abonnement à prendre en ligne.' };
  }
}

const MESSAGES = {
  non_configure: 'L’abonnement en ligne n’est pas encore ouvert. Écrivez-nous.',
  prix_mal_configure: 'L’abonnement en ligne n’est pas encore ouvert. Écrivez-nous.',
  deja_abonne: 'Votre entreprise a déjà un abonnement.',
  sans_abonnement: 'Votre entreprise n’a pas encore d’abonnement.',
  non_concerne: 'Votre entreprise n’a pas d’abonnement à prendre en ligne.',
  conditions_non_publiees: 'L’abonnement en ligne n’est pas encore ouvert. Écrivez-nous.',
  conditions_a_accepter: 'Acceptez les conditions de vente en vigueur pour vous abonner.',
  non_autorise: 'Réservé à l’administrateur de l’entreprise.',
};
export const messageAbonnement = (code) => MESSAGES[code] || 'La page de paiement n’a pas pu s’ouvrir. Réessayez.';
