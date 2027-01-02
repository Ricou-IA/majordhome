/**
 * historiqueDroits.js — le journal des changements de droits, en phrases (module pur, testé
 * scripts/historique-droits.test.mjs). Lignes de `majordhome_droits_historique` (20270112_1), la plus récente d'abord.
 */
import { REGISTRY } from './permissionsRegistry.js';
import { ROLE_LABELS, libelleAction } from './permissions.js';
import { direPortee } from './grilleDroits.js';

const JOUR = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
const HEURE = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
/** Quitter un profil maison pour un rôle standard s'écrit en deux temps : au-delà, ce sont deux gestes. */
const UN_SEUL_GESTE_MS = 10_000;

const nomProfil = (valeur) => ROLE_LABELS[valeur] || valeur || 'aucun';
const nomDroit = (ressource, action) => `${REGISTRY[ressource]?.label || ressource} : ${libelleAction(action).toLowerCase()}`;
const concernes = (details) => (details?.membres?.length > 0 ? [`Membres concernés : ${details.membres.join(', ')}`] : []);

/** Ce que dit une ligne : `quoi`, puis `avant` → `apres` quand il y a deux valeurs, puis des précisions. */
function dire(l) {
  const profil = l.profil_nom || nomProfil(l.profil);
  const membre = l.membre_nom || 'Ancien membre';
  switch (l.genre) {
    case 'droit':
      return { sujet: profil, quoi: nomDroit(l.ressource, l.action), avant: direPortee(l.ressource, l.action, l.avant), apres: direPortee(l.ressource, l.action, l.apres) };
    case 'origine':
      return {
        sujet: profil,
        quoi: 'Retour aux droits d’origine',
        precisions: (l.details?.reglages || []).map((r) => `${nomDroit(r.ressource, r.action)}, de « ${direPortee(r.ressource, r.action, r.avant)} » à « ${direPortee(r.ressource, r.action, r.apres)} »`),
      };
    case 'profil_cree': return { sujet: profil, quoi: `Profil créé à partir de « ${nomProfil(l.apres)} »` };
    case 'profil_renomme': return { sujet: profil, quoi: 'Profil renommé', avant: l.avant, apres: l.apres };
    case 'profil_actif':
      return l.apres === 'oui'
        ? { sujet: profil, quoi: 'Profil réactivé', precisions: concernes(l.details) }
        : { sujet: profil, quoi: `Profil désactivé : les droits de « ${nomProfil(l.details?.modele)} » s’appliquent`, precisions: concernes(l.details) };
    case 'profil_supprime':
      return { sujet: profil, quoi: `Profil supprimé : les droits de « ${nomProfil(l.details?.modele)} » s’appliquent`, precisions: concernes(l.details) };
    case 'membre_profil': return { sujet: membre, quoi: 'Rôle', avant: nomProfil(l.avant), apres: nomProfil(l.apres) };
    case 'membre_leads': return { sujet: membre, quoi: l.apres === 'oui' ? 'Suit des leads' : 'Ne suit plus de leads' };
    case 'membre_ajoute': return { sujet: membre, quoi: `Ajouté à l’équipe : ${nomProfil(l.apres)}` };
    default: return { sujet: profil || membre, quoi: l.genre }; // jamais masqué : un genre inconnu reste visible
  }
}

/** Réunit deux lignes qui n'étaient qu'un geste : « Stagiaire → Commercial » puis « Commercial → Responsable ». */
function reunir(lignes) {
  const sorties = [];
  for (const l of lignes) {
    const suivante = sorties[sorties.length - 1]; // plus récente que `l`
    const memeGeste = suivante?.genre === 'membre_profil' && ['membre_profil', 'membre_ajoute'].includes(l.genre)
      && l.membre_id === suivante.membre_id && l.fait_par === suivante.fait_par && l.apres === suivante.avant
      && new Date(suivante.fait_at) - new Date(l.fait_at) <= UN_SEUL_GESTE_MS;
    if (memeGeste) sorties[sorties.length - 1] = { ...l, id: suivante.id, apres: suivante.apres, fait_at: suivante.fait_at };
    else sorties.push(l);
  }
  return sorties.filter((l) => l.genre !== 'membre_profil' || l.avant !== l.apres);
}

/**
 * @param {Array<Object>} lignes la plus récente d'abord
 * @returns {Array<{ jour: string, changements: Array<{ id: number, heure: string, auteur: string, sujet: string, quoi: string, avant?: string, apres?: string, precisions: string[] }> }>}
 */
export function historiqueParJour(lignes) {
  const jours = [];
  for (const l of reunir(lignes || [])) {
    const quand = new Date(l.fait_at);
    const jour = JOUR.format(quand);
    if (jours[jours.length - 1]?.jour !== jour) jours.push({ jour, changements: [] });
    jours[jours.length - 1].changements.push({
      id: l.id, heure: HEURE.format(quand), auteur: l.fait_par_nom || 'Auteur inconnu', precisions: [], ...dire(l),
    });
  }
  return jours;
}
