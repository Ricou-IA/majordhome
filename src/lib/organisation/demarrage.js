// Démarrage d'une entreprise : ce qu'il reste à renseigner pour qu'elle serve vraiment (documents, carte, e-mails).
// Module PUR, SEUL calcul de l'encadré « Pour bien démarrer » : aucune étape n'est stockée. Une étape se lit
// soit dans les réglages de l'organisation, soit dans les quatre faits que seule la base connaît
// (public.org_demarrage_etat, migration 20261221_4 : types d'équipement, tarifs, équipe, clients).
// Règles de l'identité : identite.js ; modules : modules.js.
import { CLES_COORDONNEES, CLES_IDENTITE, validerSaisie } from './identite.js';
import { centresValides } from '../territoire-config.js';
import { moduleActif } from '../modules.js';

// L'identité n'est « faite » qu'avec les mentions de ses documents. Le nom commercial seul ne suffit pas :
// il est posé à l'inscription (migration 20261222_1), l'étape serait cochée dès la naissance.
const MENTIONS_IDENTITE = ['legal_name', 'siret', 'legal_form'];

/**
 * @param {Object|null} settings core.organizations.settings
 * @param {{ types_equipement?: boolean, tarifs?: boolean, equipe?: boolean, clients?: boolean }|null} [faits]
 *   réponse de org_demarrage_etat ; absente (chargement, refus, panne) ⇒ ces étapes sont INCONNUES (`fait: null`),
 *   jamais cochées ni dites à faire.
 * @returns {Array<{ cle: string, fenetre: 'identite'|'coordonnees'|'logo'|'metiers'|'siege'|null, titre: string, detail: string, vers: string, fait: boolean|null }>}
 *   `fenetre` : formulaire ouvert par-dessus l'accueil (Eric 2026-12-13 : pas de détour par les réglages) ;
 *   `null` = écran trop grand pour une fenêtre (équipe, import, tarifs), l'étape mène à `vers`.
 */
export function etapesDeDemarrage(settings, faits) {
  const s = settings || {};
  const connu = (cle) => (typeof faits?.[cle] === 'boolean' ? faits[cle] : null);
  const complet = (cles) => Object.keys(validerSaisie(s, cles)).length === 0;
  const renseigne = (cle) => String(s[cle] ?? '').trim() !== '';
  const etapes = [
    { cle: 'identite', fenetre: 'identite', titre: 'Identité de l’entreprise', detail: 'Raison sociale, SIRET, forme juridique : elles figurent sur vos documents.', vers: '/settings/organization', fait: complet(CLES_IDENTITE) && MENTIONS_IDENTITE.every(renseigne) },
    { cle: 'coordonnees', fenetre: 'coordonnees', titre: 'Adresse et téléphone', detail: 'Imprimés sur vos devis, contrats et e-mails.', vers: '/settings/organization?tab=contact', fait: complet(CLES_COORDONNEES) },
    { cle: 'logo', fenetre: 'logo', titre: 'Logo', detail: 'En tête de vos documents.', vers: '/settings/organization', fait: Boolean((s.logo_url || '').trim()) },
    // Activité : au moins un métier coché dans la grille (« Autre » seul, le défaut, ne dit rien de l'entreprise).
    { cle: 'activite', fenetre: 'metiers', titre: 'Vos métiers', detail: 'Ce que vous posez et entretenez : types de projet des leads et devis, équipements du parc.', vers: '/settings/activite', fait: (s.devis?.familles || []).some((f) => f?.actif && f.key !== 'autre') },
    { cle: 'equipements', fenetre: 'metiers', titre: 'Équipements de vos clients', detail: 'Les appareils que vous entretenez : ils se choisissent sur chaque fiche client.', vers: '/settings/activite', fait: connu('types_equipement') },
    // Un écran dans un module fermé n'est pas proposé : l'encadré ne pourrait jamais se compléter.
    ...(moduleActif(s, 'entretiens')
      ? [{ cle: 'tarifs', fenetre: null, titre: 'Tarifs d’entretien', detail: 'Le prix de vos contrats, par zone et par appareil.', vers: '/settings/pricing', fait: connu('tarifs') }]
      : []),
    { cle: 'siege', fenetre: 'siege', titre: 'Siège sur la carte', detail: 'Point de départ des trajets, centre de la carte du territoire.', vers: '/settings/organization?tab=territory', fait: centresValides(s.territoire_centers).length > 0 },
    { cle: 'equipe', fenetre: null, titre: 'Votre équipe', detail: 'Invitez vos collègues : chacun a son planning et ses accès.', vers: '/settings/team', fait: connu('equipe') },
    ...(moduleActif(s, 'crm')
      ? [{ cle: 'clients', fenetre: null, titre: 'Vos clients', detail: 'Importez le fichier de votre ancien logiciel, ou créez-les un par un.', vers: '/clients/import', fait: connu('clients') }]
      : []),
  ];
  // L'adresse d'expédition ne sert qu'avec le module Communication : sans lui, rien à proposer.
  if (moduleActif(s, 'communication')) {
    etapes.push({ cle: 'expediteur', fenetre: null, titre: 'Votre adresse e-mail', detail: 'Les réponses de vos clients y arrivent. Sans elle, aucun e-mail ne part (factures, rendez-vous).', vers: '/settings/communication', fait: Boolean((s.from_email || '').trim()) });
  }
  return etapes;
}

/**
 * L'encadré ne disparaît que complet : une étape inconnue n'est pas une étape faite.
 * @param {Array<{ fait: boolean|null }>} etapes
 * @returns {boolean}
 */
export function demarrageTermine(etapes) {
  return Array.isArray(etapes) && etapes.length > 0 && etapes.every((e) => e.fait === true);
}
