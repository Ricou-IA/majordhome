/**
 * chantierPerimetre.js — quels chantiers une personne voit, et lesquels sont les siens.
 * Module pur, testé par scripts/chantier-perimetre.test.mjs.
 *
 * `assigned_user_id` d'un chantier (repris du lead) porte l'id d'une FICHE COMMERCIALE
 * (majordhome.commercials.id), jamais celui du compte connecté : les deux se relient par
 * `commercials.profile_id`. Les comparer directement ne trouve jamais rien : un commercial
 * ne voyait aucun chantier, même les siens (Kevin, 2026-12-24).
 */

/** Étapes montrées au technicien : la pose est au planning, ou faite. */
export const STATUTS_TECHNICIEN = ['planification', 'realise'];

/**
 * Fiche commerciale reliée à un compte.
 * @param {Array<{ id: string, profile_id: string|null }>|undefined} commercials
 * @param {string|null|undefined} userId compte connecté
 * @returns {string|null}
 */
export function commercialDuCompte(commercials, userId) {
  if (!userId) return null;
  return (commercials || []).find((c) => c.profile_id === userId)?.id || null;
}

/** Le chantier est-il affecté à cette fiche commerciale ? Sans commercial, il n'est à personne. */
export function estMonChantier(chantier, monCommercialId) {
  return Boolean(monCommercialId) && chantier?.assigned_user_id === monCommercialId;
}

/**
 * Chantiers montrés selon le rôle. Commercial sans fiche reliée ⇒ aucun, jamais toute l'entreprise.
 * @param {Array<Object>} chantiers
 * @param {{ role: string, monCommercialId: string|null }} p
 */
export function chantiersDuRole(chantiers, { role, monCommercialId }) {
  if (role === 'commercial') return chantiers.filter((c) => estMonChantier(c, monCommercialId));
  if (role === 'technicien') return chantiers.filter((c) => STATUTS_TECHNICIEN.includes(c.chantier_status));
  return chantiers;
}
