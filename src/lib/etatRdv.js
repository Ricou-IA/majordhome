/**
 * etatRdv.js — état d'un RDV dit en une ligne de pastilles, sous le titre de sa fenêtre
 * (module PUR, testé `scripts/etat-rdv.test.mjs`).
 * ============================================================================
 * Confirmation (confirmé le… / provisoire / à confirmer), annulation avec son motif,
 * rang du jour (« J2/3 »), pose provisoire. Aucune donnée nouvelle : tout vient du RDV,
 * de etatConfirmation (confirmationRdv.js) et de positionDuJour (joursIntervention.js).
 * Tons = ceux de StatusPill (neutre, info, ok, attente, alerte) ; jamais la couleur d'une
 * personne ni le violet « facturé » (réservé au calendrier).
 * ============================================================================
 */

import { etatConfirmation } from './confirmationRdv.js';

const dateCourte = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
    : null;
};

/**
 * @param {object|null|undefined} rdv  ligne du RDV (status, cancelled_at, cancellation_reason,
 *   client_confirmed_at, provisoire, …)
 * @param {object} [options]
 * @param {{ rang: number, total: number }|null} [options.position]  cf. positionDuJour
 * @param {string|null} [options.auteur]  prénom de qui a confirmé
 * @param {Date} [options.maintenant]
 * @returns {{ cle: string, texte: string, ton: 'neutre'|'info'|'ok'|'attente'|'alerte' }[]}
 */
export function pastillesEtatRdv(rdv, { position = null, auteur = null, maintenant = new Date() } = {}) {
  if (!rdv) return [];
  const pastilles = [];
  if (rdv.status === 'cancelled') {
    const le = dateCourte(rdv.cancelled_at);
    const motif = String(rdv.cancellation_reason || '').trim();
    pastilles.push({
      cle: 'annule',
      texte: [le ? `Annulé le ${le}` : 'Annulé', motif].filter(Boolean).join(' · '),
      ton: 'neutre',
    });
    if (rdv.client_confirmed_at) pastilles.push({ cle: 'prevenu', texte: 'Le client avait été prévenu', ton: 'attente' });
    return pastilles;
  }
  const { etat, joursDepuisPose } = etatConfirmation(rdv, maintenant);
  if (etat === 'confirme') {
    const le = dateCourte(rdv.client_confirmed_at);
    pastilles.push({
      cle: 'confirmation',
      texte: ['Confirmé', le ? `le ${le}` : null, auteur ? `par ${auteur}` : null].filter(Boolean).join(' '),
      ton: 'ok',
    });
  } else if (etat === 'a_confirmer') {
    pastilles.push({ cle: 'confirmation', texte: `À confirmer · posé il y a ${joursDepuisPose} jours`, ton: 'attente' });
  } else if (etat === 'provisoire') {
    pastilles.push({ cle: 'confirmation', texte: 'Pas encore confirmé au client', ton: 'neutre' });
  }
  if (position && position.total > 1) pastilles.push({ cle: 'jour', texte: `J${position.rang}/${position.total}`, ton: 'neutre' });
  if (rdv.provisoire) pastilles.push({ cle: 'provisoire', texte: 'Pose provisoire', ton: 'attente' });
  return pastilles;
}
