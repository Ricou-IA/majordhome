/**
 * refusDroit.js — un refus de la base dit en français (module pur, testé scripts/refus-droit.test.mjs).
 * Les gardes de 20270108_2 et 20270109 lèvent un code stable (`droit_lead_modifier`…) avec le code SQL 42501.
 */
const PHRASES = {
  droit_lead_creer: 'Vos droits ne permettent pas de créer un lead.',
  droit_lead_modifier: 'Vos droits ne permettent pas de modifier ce lead.',
  droit_lead_attribuer: 'Vos droits ne permettent pas de changer le commercial de ce lead.',
  droit_chantier_modifier: 'Vos droits ne permettent pas de modifier ce chantier.',
  droit_devis_modifier: 'Vos droits ne permettent pas de modifier les devis de ce lead.',
  droit_sav_creer: 'Vos droits ne permettent pas d’ouvrir une demande SAV.',
  droit_sav_modifier: 'Vos droits ne permettent pas de modifier ce SAV.',
  droit_entretien_creer: 'Vos droits ne permettent pas de créer un entretien.',
  droit_entretien_modifier: 'Vos droits ne permettent pas de modifier cet entretien.',
  droit_contrat_prix: 'Une remise exceptionnelle reste à l’administrateur.',
  droit_planning_journees: 'Vos droits ne permettent pas d’organiser les journées.',
  droit_campagnes_voir: 'Vos droits n’ouvrent pas les campagnes.',
  droit_verrouille: 'Ce droit reste à l’administrateur.',
};

/** La base a-t-elle refusé faute de droit ? */
export function estRefusDeDroit(erreur) {
  return Object.keys(PHRASES).some((code) => String(erreur?.message || '').includes(code));
}

/**
 * Phrase à afficher : le refus en clair, sinon le message de repli de l'écran.
 * @param {{ message?: string }|null|undefined} erreur
 * @param {string} repli
 */
export function messageRefusDroit(erreur, repli) {
  const code = Object.keys(PHRASES).find((c) => String(erreur?.message || '').includes(c));
  return code ? PHRASES[code] : repli;
}
