// src/lib/deplacementRdv.js
// ============================================================================
// Déplacer un RDV existant en le glissant dans la grille de la fenêtre « Nouveau RDV »
// (Eric 2026-11-11 : « pouvoir faire glisser des RDV pour améliorer le planning »).
// Module PUR, testé : node --test scripts/deplacement-rdv.test.mjs
// ============================================================================

/**
 * Un RDV se glisse-t-il ? Non s'il est facturé (violet, la journée est close) ou si son heure
 * a été communiquée au client (`hour_confirmed_at` : figé, cf. Module Tournées) — ceux-là se
 * changent depuis le planning, en connaissance de cause.
 * @param {object} apt  ligne de `getTeamDayAvailability`
 * @returns {{ ok: boolean, raison: string|null }}
 */
export function peutDeplacer(apt) {
  if (!apt) return { ok: false, raison: null };
  if (apt.target_invoiced === true) return { ok: false, raison: 'RDV facturé' };
  if (apt.hour_confirmed_at) return { ok: false, raison: 'Heure communiquée au client (RDV figé)' };
  return { ok: true, raison: null };
}

export const CODE_RDV_FACTURE = 'rdv_facture';
const STATUTS_INACTIFS = ['cancelled', 'no_show'];
const heure = (v) => String(v ?? '').slice(0, 5);

/**
 * Un RDV facturé ne bouge plus (Eric 2026-12-13) : ni date, ni heure, ni durée, ni annulation,
 * ni suppression — quelle que soit la surface (calendrier, fenêtre du RDV, fiche chantier).
 * Notes, personnes et confirmation restent modifiables ; un champ renvoyé à l'identique
 * (enregistrement de la fenêtre sans changement) n'est pas un déplacement.
 * @param {object|null} rdv  état actuel : { target_invoiced, scheduled_date, scheduled_start, scheduled_end, duration_minutes, status }
 * @param {object|null} updates  champs à écrire ; `null` = suppression
 * @returns {string|null} motif du refus (à afficher tel quel), ou null
 */
export function refusRdvFacture(rdv, updates) {
  if (rdv?.target_invoiced !== true) return null;
  if (updates === null) return 'Ce RDV est facturé : il ne se supprime plus.';
  const u = updates || {};
  if (STATUTS_INACTIFS.includes(u.status) && u.status !== rdv.status) return 'Ce RDV est facturé : il ne s’annule plus.';
  const bouge = (u.scheduled_date != null && u.scheduled_date !== rdv.scheduled_date)
    || (u.scheduled_start != null && heure(u.scheduled_start) !== heure(rdv.scheduled_start))
    || (u.scheduled_end != null && heure(u.scheduled_end) !== heure(rdv.scheduled_end))
    || (u.duration_minutes != null && Number(u.duration_minutes) !== Number(rdv.duration_minutes));
  return bouge ? 'Ce RDV est facturé : il ne se déplace plus.' : null;
}

/** Message à afficher pour une erreur de RDV : le motif d'un refus « facturé », sinon `defaut`. */
export function messageErreurRdv(err, defaut) {
  return err?.code === CODE_RDV_FACTURE ? err.message : defaut;
}

/**
 * Ce qu'il faut écrire pour un déplacement : l'horaire (toujours) et, si le RDV change de
 * colonne, la réaffectation — la personne d'origine remplacée par la nouvelle parmi les
 * techniciens, ou le commercial assigné. Un RDV à plusieurs techniciens garde les autres.
 * @param {object} apt  { technician_ids, assigned_commercial_id }
 * @param {{ fromMemberId: string, toMemberId: string, date: string, startTime: string, endTime: string, duration: number }} d
 * @returns {{ horaire: object, reaffectation: object|null, inchange: boolean }}
 */
export function patchDeplacement(apt, { fromMemberId, toMemberId, date, startTime, endTime, duration }) {
  const horaire = { scheduled_date: date, scheduled_start: startTime, scheduled_end: endTime, duration_minutes: duration };
  let reaffectation = null;
  if (toMemberId && fromMemberId && toMemberId !== fromMemberId) {
    const techs = apt?.technician_ids || [];
    if (techs.includes(fromMemberId)) {
      const suivants = techs.map((id) => (id === fromMemberId ? toMemberId : id));
      reaffectation = { technicianIds: [...new Set(suivants)] };
    } else if (apt?.assigned_commercial_id === fromMemberId) {
      reaffectation = { assigned_commercial_id: toMemberId };
    }
  }
  const memeHoraire = String(apt?.scheduled_start || '').slice(0, 5) === startTime
    && apt?.scheduled_date === date;
  return { horaire, reaffectation, inchange: memeHoraire && !reaffectation };
}

/**
 * Patch qui remet le RDV dans son état d'avant (bouton « Annuler » du déplacement).
 * @param {object} apt  état d'origine
 * @param {object|null} reaffectation  celle qui a été appliquée
 * @returns {{ horaire: object, reaffectation: object|null }}
 */
export function patchRetour(apt, reaffectation) {
  return {
    horaire: {
      scheduled_date: apt.scheduled_date,
      scheduled_start: String(apt.scheduled_start || '').slice(0, 5),
      scheduled_end: apt.scheduled_end ? String(apt.scheduled_end).slice(0, 5) : null,
      duration_minutes: apt.duration_minutes,
    },
    reaffectation: !reaffectation ? null
      : ('technicianIds' in reaffectation
        ? { technicianIds: apt.technician_ids || [] }
        : { assigned_commercial_id: apt.assigned_commercial_id || null }),
  };
}
