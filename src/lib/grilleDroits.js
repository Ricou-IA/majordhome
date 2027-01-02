/**
 * grilleDroits.js — ce que l'écran « Droits d'accès » montre d'un profil (module pur, testé
 * scripts/grille-droits.test.mjs). Les droits eux-mêmes sont dans permissionsRegistry.js.
 */
import { PORTEES, REGISTRY } from './permissionsRegistry.js';
import { iaOuverte, moduleActif } from './modules.js';

/** Rubriques de l'écran, dans l'ordre d'affichage. Toute ressource du registre est dans une seule. */
export const RUBRIQUES = [
  { cle: 'ventes', titre: 'Ventes', ressources: ['pipeline', 'clients', 'devis', 'articles', 'contrats', 'boutique', 'campagnes'] },
  { cle: 'terrain', titre: 'Terrain', ressources: ['chantiers', 'planning', 'entretiens', 'sav', 'facturation', 'maintenance'] },
  { cle: 'outils', titre: 'Études et outils', ressources: ['pv_calculator', 'thermal_study', 'clim', 'territoire', 'documents', 'assistant_pieces', 'voice_recorder'] },
  { cle: 'developpement', titre: 'Développement', ressources: ['cedants', 'prospection_commerciale', 'visibilite', 'meta_ads'] },
  { cle: 'general', titre: 'Général', ressources: ['dashboard', 'settings'] },
];

/** Ressource d'un module que l'entreprise peut ne pas avoir : sa ligne ne s'affiche que module ouvert. */
const OUVERTE_SI = {
  entretiens: (s) => moduleActif(s, 'entretiens'),
  sav: (s) => moduleActif(s, 'entretiens'),
  contrats: (s) => moduleActif(s, 'entretiens'),
  facturation: (s) => moduleActif(s, 'entretiens'), // entretiens, SAV et mensualisation : rien à facturer ailleurs
  boutique: (s) => moduleActif(s, 'webshop'),
  campagnes: (s) => moduleActif(s, 'communication'),
  cedants: (s) => moduleActif(s, 'cedants'),
  prospection_commerciale: (s) => moduleActif(s, 'prospection'),
  visibilite: (s) => moduleActif(s, 'geogrid'),
  clim: (s) => moduleActif(s, 'climatisation'),
  maintenance: (s) => moduleActif(s, 'maintenance'),
  pv_calculator: (s) => moduleActif(s, 'solaire'),
  thermal_study: (s) => moduleActif(s, 'thermique'),
  meta_ads: (s) => moduleActif(s, 'meta_ads'),
  documents: (s) => iaOuverte(s, 'documentation'),
  assistant_pieces: (s) => iaOuverte(s, 'depannage'),
};

/** Précisions affichées sous un droit dont le nom ne suffit pas. */
export const PRECISIONS = {
  'pipeline.view': 'Les siens : les leads attribués à la personne.',
  'pipeline.edit': 'Contacter, planifier, requalifier, noter un échange.',
  'chantiers.view': 'Les siens : ceux de ses leads et ceux où elle est au planning.',
  'chantiers.receptionner': 'Faire passer une pose planifiée en « Réceptionné », et le PV.',
  'entretiens.view': 'Les siens : ceux que la personne a créés ou où elle est au planning.',
  'sav.view': 'Les siens : ceux que la personne a créés ou où elle est au planning.',
  'sav.cloturer': '« Intervention faite », compte rendu et notes. Le reste de la demande relève de « Modifier ».',
  'planning.create': 'Poser, déplacer et annuler un rendez-vous.',
  'planning.chiffre': 'Montant programmé et charge de chaque technicien, au planning et à l’accueil.',
  'planning.journees': 'Figer les heures d’une journée, imposer un départ ou un retour à l’agence.',
  'chantiers.avant_pose': 'Gagné, commandes, à planifier. Sans ce droit : posés au planning et réceptionnés.',
  'entretiens.programmer': 'Cartes à planifier, campagne d’appels, cartes encaissées. Sans ce droit : ce qui est au planning ou fait.',
  'entretiens.certificats': 'Poser ou retirer un « conforme », offrir une pièce, choisir le technicien du certificat.',
  'contrats.edit': 'Créer, signer, clore, et choisir les appareils du contrat.',
  'clients.delete': 'Importer des clients et fusionner deux fiches aussi.',
  'devis.view': 'Les siens : ceux que la personne a créés et ceux de ses leads.',
  'facturation.emettre': 'Facture d’un entretien ou d’un SAV, envoi au client, avoir.',
  'facturation.encaisser': 'Ranger une carte réalisée dans « Encaissé ».',
  'boutique.traiter': 'Faire avancer une commande, l’annuler, noter son suivi.',
  'campagnes.view': 'Voir les campagnes ouvertes par l’administrateur et les envoyer.',
  'settings.view': 'Équipe, droits, réglages et abonnement.',
};

/**
 * Rubriques et ressources à montrer pour cette entreprise.
 * @param {object|null|undefined} settings réglages de l'organisation
 * @returns {Array<{ cle: string, titre: string, ressources: Array<{ cle: string, label: string, actions: Array<{ cle: string, portees: boolean, verrou: boolean }> }> }>}
 */
export function rubriquesDroits(settings) {
  return RUBRIQUES
    .map((r) => ({
      ...r,
      ressources: r.ressources
        .filter((cle) => !OUVERTE_SI[cle] || OUVERTE_SI[cle](settings))
        .map((cle) => ({
          cle,
          label: REGISTRY[cle].label,
          actions: Object.entries(REGISTRY[cle].actions)
            .map(([action, spec]) => ({ cle: action, portees: spec.portees === true, verrou: spec.verrou === true }))
            .sort((a, b) => (a.cle === 'delete') - (b.cle === 'delete')), // « Supprimer » ferme la liste
        })),
    }))
    .filter((r) => r.ressources.length > 0);
}

/** Ressources absentes de l'écran parce que leur module est fermé pour l'entreprise : leurs libellés. */
export function ressourcesFermees(settings) {
  return RUBRIQUES.flatMap((r) => r.ressources)
    .filter((cle) => OUVERTE_SI[cle] && !OUVERTE_SI[cle](settings))
    .map((cle) => REGISTRY[cle].label);
}

/** La portée dite à l'écran : trois mots quand l'objet a un propriétaire, oui ou non sinon. */
export function direPortee(resource, action, portee) {
  if (aPortees(resource, action)) return { aucun: 'Aucun', siens: 'Les siens', tous: 'Tous' }[portee] || portee;
  return portee === 'aucun' ? 'Non' : 'Oui';
}

const rang = (portee) => PORTEES.indexOf(portee);
const aPortees = (resource, action) => REGISTRY[resource]?.actions?.[action]?.portees === true;

/**
 * Réglages à enregistrer quand on choisit une portée : le droit choisi, et ceux qu'il entraîne.
 * On n'agit pas plus large que ce qu'on voit : élargir « Modifier » élargit « Voir », réduire
 * « Voir » réduit le reste. Ne concerne que les droits à portée d'une même ressource.
 * @param {string} resource
 * @param {string} action
 * @param {'aucun'|'siens'|'tous'} choix
 * @param {(action: string) => string} porteeActuelle
 * @returns {Array<{ action: string, portee: string }>}
 */
export function reglagesPour(resource, action, choix, porteeActuelle) {
  const reglages = [{ action, portee: choix }];
  if (!aPortees(resource, action)) return reglages;
  if (action === 'view') {
    Object.keys(REGISTRY[resource].actions)
      .filter((a) => a !== 'view' && aPortees(resource, a) && rang(porteeActuelle(a)) > rang(choix))
      .forEach((a) => reglages.push({ action: a, portee: choix }));
  } else if (aPortees(resource, 'view') && rang(porteeActuelle('view')) < rang(choix)) {
    reglages.push({ action: 'view', portee: choix });
  }
  return reglages;
}

/**
 * Droits qui vont plus loin que ce que le profil voit (repris d'avant la portée : Cimaj, leads).
 * Signalés, jamais corrigés tout seuls.
 * @param {(resource: string, action: string) => string} portee
 * @returns {Array<{ resource: string, action: string }>}
 */
export function droitsPlusLargesQueLaVue(portee) {
  return Object.entries(REGISTRY).flatMap(([resource, def]) => Object.keys(def.actions)
    .filter((a) => a !== 'view' && aPortees(resource, a) && aPortees(resource, 'view') && rang(portee(resource, a)) > rang(portee(resource, 'view')))
    .map((action) => ({ resource, action })));
}

/**
 * Le profil en quelques phrases, telles qu'on les dirait à la personne.
 * @param {(resource: string, action: string) => string} portee
 * @param {object|null|undefined} settings
 * @returns {string[]}
 */
export function resumeProfil(portee, settings) {
  const ouverte = (r) => !OUVERTE_SI[r] || OUVERTE_SI[r](settings);
  const oui = (r, a) => ouverte(r) && portee(r, a) !== 'aucun';
  const phrases = [];

  const nomme = (r, tous, siens) => (!ouverte(r) ? null : { tous, siens, aucun: null }[portee(r, 'view')]);
  const voit = [
    nomme('pipeline', 'tous les leads', 'ses leads'),
    nomme('chantiers', 'tous les chantiers', 'ses chantiers'),
    nomme('entretiens', 'tous les entretiens', 'ses entretiens'),
    nomme('sav', 'tous les SAV', 'ses SAV'),
    nomme('devis', 'les devis', 'ses devis'),
    oui('clients', 'view') ? 'les clients' : null,
  ].filter(Boolean);
  phrases.push(voit.length > 0 ? `Voit ${enumerer(voit)}.` : 'Ne voit ni leads, ni chantiers, ni clients.');

  const cree = [
    oui('pipeline', 'create') ? 'des leads' : null,
    oui('clients', 'create') ? 'des clients' : null,
    oui('devis', 'create') ? 'des devis' : null,
    oui('planning', 'create') ? 'des rendez-vous' : null,
    oui('sav', 'create') ? 'des SAV' : null,
  ].filter(Boolean);
  phrases.push(cree.length > 0 ? `Crée ${enumerer(cree)}.` : 'Ne crée rien.');

  const pas = [
    ouverte('pipeline') && !oui('pipeline', 'view') ? 'les leads' : null,
    !oui('devis', 'view') ? 'les devis' : null,
    oui('devis', 'view') && !oui('devis', 'marges') ? 'les marges des devis' : null,
  ].filter(Boolean);
  if (pas.length > 0) phrases.push(pas.length === 1 ? `Ne voit pas ${pas[0]}.` : `Ne voit ni ${pas.join(', ni ')}.`);
  return phrases;
}

function enumerer(mots) {
  return mots.length < 2 ? mots.join('') : `${mots.slice(0, -1).join(', ')} et ${mots[mots.length - 1]}`;
}
