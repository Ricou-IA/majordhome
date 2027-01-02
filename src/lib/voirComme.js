/**
 * voirComme.js — ce qu'un membre voit et peut faire, et pourquoi (module pur, testé scripts/voir-comme.test.mjs).
 * L'onglet « Ses droits » de la fiche d'un membre. Né de Cimaj (2026-12-29) : un stagiaire ne voyait aucun lead,
 * et rien à l'écran ne disait si c'était son profil, un réglage, ou qu'il n'en suivait pas.
 *
 * Aucun calcul de droit ici : la chaîne est celle de tout le monde (`expliquerPortee`, permissionsRegistry.js).
 */
import { PRECISIONS, direPortee, droitsPlusLargesQueLaVue, resumeProfil, ressourcesFermees, rubriquesDroits } from './grilleDroits.js';
import { ROLE_LABELS, libelleAction } from './permissions.js';
import { REGISTRY, expliquerPortee } from './permissionsRegistry.js';
import { moduleActif } from './modules.js';

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/**
 * @param {Object} p
 * @param {string} p.role                rôle standard (`computeEffectiveRole`)
 * @param {{ label: string, code: string, is_active: boolean }|null} p.profilMaison  profil maison porté, actif ou non
 * @param {Object} p.permissionMap       réglages de l'entreprise (`usePermissions`)
 * @param {Object|null} p.settings       réglages de l'organisation (modules ouverts)
 * @param {boolean} p.suitDesLeads       coché « Suit des leads »
 * @param {number|null} p.nbLeads        leads attribués ; null = pas encore lu, ou illisible : on n'en dit rien
 */
export function voirComme({ role, profilMaison = null, permissionMap, settings, suitDesLeads, nbLeads = null }) {
  const maison = profilMaison?.is_active ? profilMaison : null;
  const modele = ROLE_LABELS[role] || role;
  const nom = maison?.label || modele;
  const lire = (ressource, action) => expliquerPortee(permissionMap, role, ressource, action, maison?.code || null);
  const portee = (ressource, action) => lire(ressource, action).portee;
  const admin = role === 'org_admin';

  const raisons = {
    administrateur: null, // dits une fois, en tête : la ligne ne porte que ce qui s'en écarte
    origine: null,
    verrou: 'Réservé à l’administrateur',
    reglage: `Réglé par vous sur « ${nom} »`,
  };
  const rubriques = rubriquesDroits(settings).map((r) => ({
    cle: r.cle,
    titre: r.titre,
    ressources: r.ressources.map((x) => ({
      cle: x.cle,
      label: x.label,
      droits: x.actions.map((a) => {
        const { portee: p, raison } = lire(x.cle, a.cle);
        return {
          cle: a.cle,
          libelle: libelleAction(a.cle),
          valeur: direPortee(x.cle, a.cle, p),
          ouvert: p !== 'aucun',
          raison: raisons[raison],
          precision: PRECISIONS[`${x.cle}.${a.cle}`] || null,
        };
      }),
    })),
  }));

  return {
    nom,
    cleProfil: admin ? null : maison?.code || role, // l'administrateur n'a pas de grille à régler
    phrases: admin ? ['Administrateur : voit et fait tout, réglages et équipe compris.'] : resumeProfil(portee, settings),
    origine: admin ? null : `Sans précision, c’est le droit d’origine de « ${modele} ».`,
    alertes: admin ? [] : alertesDe({ portee, profilMaison, modele, settings, suitDesLeads, nbLeads }),
    fermes: ressourcesFermees(settings),
    rubriques,
  };
}

/** Ce qui explique un écran vide ou un droit sans effet. `ton` : 'attente' = à corriger, 'info' = à savoir. */
function alertesDe({ portee, profilMaison, modele, settings, suitDesLeads, nbLeads }) {
  const alertes = [];
  if (profilMaison && !profilMaison.is_active) {
    alertes.push({ ton: 'attente', texte: `Son profil « ${profilMaison.label} » est désactivé : ce sont les droits de « ${modele} » qui s’appliquent.` });
  }
  if (moduleActif(settings, 'crm') && portee('pipeline', 'view') === 'siens') {
    if (nbLeads > 0) {
      alertes.push({ ton: 'info', texte: `Ne voit que ses leads : ${pluriel(nbLeads, 'lead')} ${nbLeads > 1 ? 'lui sont attribués' : 'lui est attribué'}.` });
      if (!suitDesLeads) alertes.push({ ton: 'attente', texte: 'On ne peut plus lui en attribuer : « Suit des leads » n’est pas coché.' });
    } else if (!suitDesLeads) {
      alertes.push({ ton: 'attente', texte: 'Ne voit que ses leads, et n’en suit aucun : son écran Leads est vide. Cochez « Suit des leads », ou réglez Leads, Voir, sur « Tous ».' });
    } else if (nbLeads === 0) {
      alertes.push({ ton: 'attente', texte: 'Ne voit que ses leads, et aucun ne lui est attribué : son écran Leads est vide.' });
    }
  }
  const fermes = new Set(ressourcesFermees(settings));
  for (const { resource, action } of droitsPlusLargesQueLaVue(portee)) {
    if (fermes.has(REGISTRY[resource].label)) continue;
    alertes.push({ ton: 'attente', texte: `${REGISTRY[resource].label} : « ${libelleAction(action)} » est réglé plus large que « Voir » : seul ce qui lui est visible peut être modifié.` });
  }
  return alertes;
}
