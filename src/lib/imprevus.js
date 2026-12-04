/**
 * imprevus.js — imprévus d'un RDV : annulation ou décalage avec un motif (module PUR).
 * ============================================================================
 * Aucun import React / Supabase ; testé `scripts/imprevus.test.mjs`.
 *
 * Un imprévu = un motif pris dans une liste fermée (mêmes clés que la contrainte de
 * `majordhome.appointment_imprevus`, migration 20261204_1) + un commentaire libre,
 * obligatoire pour « Autre ». Annuler et « Décaler le RDV… » (zone Imprévus de la
 * fenêtre) le demandent (« Modifier le RDV », correction sans motif, retiré le 2026-12-04).
 *
 * Le texte d'annulation reste écrit dans `appointments.cancellation_reason`
 * (« Météo — pluie forte ») : bandeau, historique, infobulle et les annulations
 * antérieures (texte libre) se lisent sans changement.
 * ============================================================================
 */

import { etatConfirmation, deplacementDemandeAccord } from './confirmationRdv.js';
import { findMemberConflicts } from './scheduleConflicts.js';

/** Motifs proposés (clés stockées en base, libellés affichés). */
export const MOTIFS_IMPREVU = Object.freeze([
  { value: 'client_absent', label: 'Client absent' },
  { value: 'meteo', label: 'Météo' },
  { value: 'materiel_non_livre', label: 'Matériel non livré' },
  { value: 'panne', label: 'Panne' },
  { value: 'malade', label: 'Personne malade' },
  { value: 'demande_client', label: 'Demande du client' },
  { value: 'autre', label: 'Autre' },
]);

/** Longueur minimale du commentaire quand le motif est « Autre » (contrainte en base). */
export const COMMENTAIRE_AUTRE_MIN = 3;
/** Longueur maximale d'un commentaire (contrainte en base). */
export const COMMENTAIRE_MAX = 1000;

/**
 * @param {string|null|undefined} code
 * @returns {string} libellé du motif, '' si inconnu
 */
export function libelleMotif(code) {
  return MOTIFS_IMPREVU.find((m) => m.value === code)?.label || '';
}

/**
 * @param {{ motif?: string|null, commentaire?: string|null }} saisie
 * @returns {{ ok: boolean, erreur: string|null }}
 */
export function validerImprevu({ motif, commentaire } = {}) {
  if (!libelleMotif(motif)) return { ok: false, erreur: 'Choisissez un motif.' };
  const texte = String(commentaire || '').trim();
  if (texte.length > COMMENTAIRE_MAX) {
    return { ok: false, erreur: `Le commentaire ne doit pas dépasser ${COMMENTAIRE_MAX} caractères.` };
  }
  if (motif === 'autre' && texte.length < COMMENTAIRE_AUTRE_MIN) {
    return { ok: false, erreur: 'Précisez le motif en quelques mots.' };
  }
  return { ok: true, erreur: null };
}

/**
 * Texte écrit dans `cancellation_reason` : « Météo — pluie forte », ou le libellé seul.
 * @param {{ motif?: string|null, commentaire?: string|null }} saisie
 * @returns {string}
 */
export function texteAnnulation({ motif, commentaire } = {}) {
  const libelle = libelleMotif(motif);
  const texte = String(commentaire || '').trim();
  if (!libelle) return texte;
  return texte ? `${libelle} — ${texte}` : libelle;
}

/**
 * Avertissement à afficher avant d'annuler ou de décaler un RDV dont le client a eu l'heure.
 * Décalage : seulement pour un RDV à venir confirmé (la base retire alors la confirmation).
 * Annulation : dès que le RDV est confirmé (la confirmation reste en base, pour l'historique).
 * @param {object|null|undefined} rdv
 * @param {'annulation'|'decalage'} action
 * @param {Date} [maintenant]
 * @returns {string|null}
 */
export function avertissementConfirmation(rdv, action, maintenant = new Date()) {
  if (!rdv) return null;
  if (action === 'decalage') {
    return deplacementDemandeAccord(rdv, maintenant)
      ? 'Le client avait eu cette heure. Après le décalage, appelez-le puis reconfirmez le RDV.'
      : null;
  }
  return etatConfirmation(rdv, maintenant).etat === 'confirme'
    ? 'Le client avait été prévenu : pensez à l’appeler.'
    : null;
}

const heure = (h) => (h ? String(h).slice(0, 5) : null);

/**
 * Ligne du journal `majordhome_appointment_imprevus` (sans auteur : posé par la base).
 * @param {object} p
 * @param {'annulation'|'decalage'} p.kind
 * @param {{ id: string, org_id: string, scheduled_date?: string|null, scheduled_start?: string|null,
 *   scheduled_end?: string|null, client_confirmed_at?: string|null }} p.rdv  RDV AVANT l'imprévu
 * @param {string} p.motif
 * @param {string|null} [p.commentaire]
 * @param {{ date: string, startTime?: string|null, endTime?: string|null }|null} [p.nouveau]  décalage seulement
 * @returns {object}
 */
export function ligneImprevu({ kind, rdv, motif, commentaire = null, nouveau = null }) {
  const texte = String(commentaire || '').trim();
  return {
    org_id: rdv.org_id,
    appointment_id: rdv.id,
    kind,
    motif,
    commentaire: texte || null,
    ancien_date: rdv.scheduled_date || null,
    ancien_debut: heure(rdv.scheduled_start),
    ancien_fin: heure(rdv.scheduled_end),
    nouveau_date: kind === 'decalage' ? (nouveau?.date || null) : null,
    nouveau_debut: kind === 'decalage' ? heure(nouveau?.startTime) : null,
    nouveau_fin: kind === 'decalage' ? heure(nouveau?.endTime) : null,
    client_etait_confirme: !!rdv.client_confirmed_at,
  };
}

/**
 * Ce que l'annulation fait à la carte, à dire avant de confirmer.
 * Dernier jour actif d'un chantier : le chantier sort de « Planifié » (recomputeChantierAfterUnschedule).
 * @param {{ estPose: boolean, position: { total: number }|null }} p  position : cf. positionDuJour
 * @returns {string|null}
 */
export function effetAnnulation({ estPose, position }) {
  return estPose && position?.total === 1 ? 'Ce chantier repassera à planifier.' : null;
}

/**
 * Rappel après un décalage : les autres jours du chantier ou de la carte ne bougent pas
 * (pas de décalage en cascade).
 * @param {{ rang: number }[]} suivants  cf. positionDuJour
 * @returns {string|null}
 */
export function messageJoursSuivants(suivants) {
  if (!suivants?.length) return null;
  const liste = suivants.map((s) => `J${s.rang}`).join(', ');
  return suivants.length > 1
    ? `Les jours suivants (${liste}) n’ont pas bougé : vérifiez leurs dates.`
    : `Le jour suivant (${liste}) n’a pas bougé : vérifiez sa date.`;
}

/**
 * RDV actifs qui occupent déjà le créneau d'un RDV annulé qu'on veut rétablir, pour l'une de
 * ses personnes (techniciens ou commercial). Le RDV lui-même n'est jamais compté.
 * @param {{ id: string, scheduled_date: string, scheduled_start?: string|null, scheduled_end?: string|null,
 *   duration_minutes?: number|null, technician_ids?: string[], assigned_commercial_id?: string|null }} rdv
 * @param {object[]} rdvsConnus  RDV chargés (plage affichée du planning)
 * @returns {object[]}
 */
export function conflitsAuRetablissement(rdv, rdvsConnus) {
  if (!rdv?.scheduled_date || !rdv?.scheduled_start) return [];
  const debut = heure(rdv.scheduled_start);
  const fin = heure(rdv.scheduled_end) || (() => {
    const [h, m] = debut.split(':').map(Number);
    const t = h * 60 + m + (rdv.duration_minutes || 60);
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  })();
  const autres = (rdvsConnus || []).filter((a) => a.id !== rdv.id)
    .map((a) => ({ ...a, scheduled_start: heure(a.scheduled_start), scheduled_end: heure(a.scheduled_end) }));
  const personnes = [...(rdv.technician_ids || []), rdv.assigned_commercial_id].filter(Boolean);
  const trouves = new Map();
  personnes.forEach((p) => findMemberConflicts({ date: rdv.scheduled_date, startTime: debut, endTime: fin }, p, autres)
    .forEach((a) => trouves.set(a.id, a)));
  return [...trouves.values()];
}
