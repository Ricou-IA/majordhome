/**
 * droitsIntervention.js — ce qu'on peut faire d'une carte d'entretien ou de SAV (module pur, testé
 * scripts/droits-intervention.test.mjs). Même règle que le déclencheur de la base
 * `interventions_garde_droits` (20270109_2) : l'écran ne propose pas un geste que la base refuserait.
 *
 * @typedef {Object} DroitsIntervention  ce que rend `lireDroits(can, portee)`
 */

/**
 * Les droits qui comptent sur une carte, lus une fois.
 * @param {(ressource: string, action: string) => boolean} can
 * @param {(ressource: string, action: string) => string} portee
 * @returns {DroitsIntervention}
 */
export function lireDroits(can, portee) {
  return {
    savModifier: can('sav', 'edit'),
    savCloturer: can('sav', 'cloturer'),
    entretienModifier: can('entretiens', 'edit'),
    planifier: can('planning', 'create'),
    encaisser: can('facturation', 'encaisser'),
    facturer: can('facturation', 'emettre'),
    devisModifier: portee('devis', 'edit') !== 'aucun',
  };
}

/** Peut-on tout modifier sur cette carte ? Un SAV fait avec l'entretien se suit côté Entretiens. */
export function peutModifierCarte(item, d) {
  if (!item) return false;
  if (item.intervention_type !== 'sav') return d.entretienModifier === true;
  return d.savModifier === true || (item.includes_entretien === true && d.entretienModifier === true);
}

/** Peut-on écrire le compte rendu et les notes ? Qui modifie la carte, et qui clôture un SAV sur place. */
export function peutRendreCompte(item, d) {
  return peutModifierCarte(item, d) || (item?.intervention_type === 'sav' && d.savCloturer === true);
}

/**
 * Peut-on faire passer cette carte à ce statut ?
 * @param {{ intervention_type?: string, workflow_status?: string, includes_entretien?: boolean }} item
 * @param {string} statut statut visé
 * @param {DroitsIntervention} d
 */
export function peutPasserEn(item, statut, d) {
  if (!item) return false;
  if (peutModifierCarte(item, d)) return true;
  const actuel = item.workflow_status;
  const sav = item.intervention_type === 'sav';
  const fini = actuel === 'realise' || actuel === 'facture';
  if (d.planifier && !fini && ['planifie', 'a_planifier'].includes(statut)) return true;
  if (sav && d.savCloturer && !fini && statut === 'realise') return true;
  if ((d.encaisser || d.facturer) && fini && ['realise', 'facture'].includes(statut) && statut !== actuel) return true;
  return sav && d.devisModifier && !fini && actuel !== 'planifie'
    && ['demande', 'devis_envoye', 'pieces_commandees', 'a_planifier'].includes(statut);
}
