/**
 * perimetre.js — « les siens » : à qui appartient un lead, un chantier, une intervention, et ce
 * qu'une portée ('aucun' | 'siens' | 'tous', src/lib/permissionsRegistry.js) laisse voir ou faire.
 * Module pur, testé par scripts/perimetre.test.mjs. Seule définition à l'écran ; la base a la même
 * (majordhome.mon_perimetre_*, migration 20270108_1).
 *
 * `assigned_user_id` d'un lead ou d'un chantier porte l'id d'une FICHE COMMERCIALE
 * (majordhome.commercials.id), jamais celui du compte connecté : les comparer directement ne
 * trouve jamais rien (Kevin, 2026-12-24). Le « moi » arrive donc de la base, déjà traduit.
 *
 * @typedef {Object} Moi  ce que rend `usePerimetre().moi` (RPC mon_perimetre)
 * @property {string|null} userId
 * @property {string[]} fiches         mes fiches commerciales, actives ou non
 * @property {string[]} interventions  entretiens et SAV où je suis posé au planning
 * @property {string[]} chantiers      chantiers où je suis posé au planning
 */

export const PERSONNE = Object.freeze({ userId: null, fiches: [], interventions: [], chantiers: [] });

/** Étapes montrées sans le droit « Voir avant la pose » : la pose est au planning, ou faite. */
export const ETAPES_POSEES = ['planification', 'realise'];

/** Lead attribué à l'une de mes fiches commerciales. Sans commercial, il n'est à personne. */
export function leadEstLeMien(lead, moi = PERSONNE) {
  return Boolean(lead?.assigned_user_id) && moi.fiches.includes(lead.assigned_user_id);
}

/** Chantier dont le lead m'est attribué, ou sur lequel je suis posé au planning. */
export function chantierEstLeMien(chantier, moi = PERSONNE) {
  return leadEstLeMien(chantier, moi) || (Boolean(chantier?.id) && moi.chantiers.includes(chantier.id));
}

/** Devis que j'ai créé, ou dont le lead m'est attribué (`lead_assigned_user_id` de majordhome_quotes). */
export function devisEstLeMien(devis, moi = PERSONNE) {
  if (!devis) return false;
  if (moi.userId && devis.created_by === moi.userId) return true;
  return Boolean(devis.lead_assigned_user_id) && moi.fiches.includes(devis.lead_assigned_user_id);
}

/** Entretien ou SAV que j'ai créé, ou sur lequel je suis posé au planning. */
export function interventionEstLaMienne(intervention, moi = PERSONNE) {
  if (!intervention) return false;
  if (moi.userId && intervention.created_by === moi.userId) return true;
  return Boolean(intervention.id) && moi.interventions.includes(intervention.id);
}

/**
 * Une portée laisse-t-elle agir sur CET objet ?
 * @param {'aucun'|'siens'|'tous'} portee
 * @param {boolean} estLeMien
 */
export function peutSur(portee, estLeMien) {
  return portee === 'tous' || (portee === 'siens' && estLeMien === true);
}

/** Garde les objets que la portée laisse voir. */
export function filtrerParPortee(liste, portee, estLeMien) {
  if (portee === 'tous') return liste;
  if (portee !== 'siens') return [];
  return liste.filter((objet) => estLeMien(objet));
}

/**
 * Chantiers montrés : la portée, puis les étapes (droit « Chantiers : voir avant la pose »).
 * @param {Array<Object>} chantiers
 * @param {{ portee: string, moi: Moi, poseesSeulement?: boolean }} p
 */
export function chantiersVisibles(chantiers, { portee, moi, poseesSeulement = false }) {
  const visibles = filtrerParPortee(chantiers, portee, (c) => chantierEstLeMien(c, moi));
  return poseesSeulement ? visibles.filter((c) => ETAPES_POSEES.includes(c.chantier_status)) : visibles;
}

/**
 * Phrase qui dit pourquoi l'écran est réduit (null = rien à dire). Un écran réduit le dit :
 * jamais un tableau vide sans explication.
 * @param {'leads'|'chantiers'|'devis'|'entretiens'|'sav'} quoi
 * @param {{ portee: string, moi: Moi, inconnu?: boolean }} p  `inconnu` = le périmètre n'a pas pu être lu
 */
export function phrasePortee(quoi, { portee, moi, inconnu = false }) {
  if (portee !== 'siens') return null;
  if (inconnu) return 'Vos droits n’ont pas pu être lus : la liste peut être incomplète.';
  if (quoi === 'leads') {
    return moi.fiches.length > 0
      ? 'Vous voyez les leads qui vous sont attribués.'
      : 'Vous voyez les leads qui vous sont attribués, et on ne peut pas encore vous en attribuer : l’administrateur doit cocher « Suit des leads » dans votre fiche.';
  }
  if (quoi === 'devis') return 'Vous voyez les devis que vous avez créés et ceux de vos leads.';
  if (quoi === 'chantiers') return 'Vous voyez les chantiers de vos leads et ceux où vous êtes au planning.';
  if (quoi === 'entretiens') return 'Vous voyez les entretiens que vous avez créés et ceux où vous êtes au planning.';
  return 'Vous voyez les demandes que vous avez créées et celles où vous êtes au planning.';
}
