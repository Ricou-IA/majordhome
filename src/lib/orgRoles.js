// src/lib/orgRoles.js
// ============================================================================
// Profils « maison » — logique de PRÉSENTATION (module pur, aucun import).
// Un profil maison = libellé propre à l'org + rôle standard dont il part (base_role, jamais affiché,
// Eric 2026-11-21). Il en copie les droits le jour de sa création et vit ensuite sa vie (20270109_1) :
// aucun écran ne teste plus un nom de rôle, la grille dit tout.
// Testé : node --test scripts/org-roles.test.mjs
// ============================================================================

const ORG_ROLE_PREFIX = 'org:';
export const BASE_ROLES = ['team_leader', 'commercial', 'technicien'];

/** Point de départ des droits, dit en une phrase à la création d'un profil. */
export const BASE_ROLE_HINTS = {
  team_leader: 'Voit et modifie tout, facture, organise les journées.',
  commercial: 'Ses leads et ses chantiers, les devis, le planning.',
  technicien: 'Clients, chantiers posés, entretiens et SAV, son planning.',
};

const STANDARD_ROLES = ['org_admin', 'team_leader', 'commercial', 'technicien'];
const actifs = (orgRoles) => (orgRoles || []).filter((r) => r.is_active !== false);

/** Valeur d'option d'un profil maison dans un <select> de rôle. */
export function roleChoiceValue(orgRole) {
  return `${ORG_ROLE_PREFIX}${orgRole.id}`;
}

/** Décode une valeur de <select> : rôle standard ou profil maison, null si inconnue. */
export function parseRoleChoice(value) {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith(ORG_ROLE_PREFIX)) {
    const orgRoleId = value.slice(ORG_ROLE_PREFIX.length);
    return orgRoleId ? { kind: 'org', orgRoleId } : null;
  }
  if (STANDARD_ROLES.includes(value)) return { kind: 'standard', role: value };
  return null;
}

/** Options d'un <select> de rôle : standards puis profils maison ACTIFS. */
export function buildRoleOptions(standardRoles, labels, orgRoles) {
  return [
    ...standardRoles.map((role) => ({ value: role, label: labels[role] || role })),
    ...actifs(orgRoles).map((r) => ({ value: roleChoiceValue(r), label: r.label })),
  ];
}

/** Libellé d'un membre : son profil maison s'il en porte un, sinon son rôle standard. */
export function memberRoleDisplay(effectiveRole, orgRole, labels) {
  if (orgRole) return { label: orgRole.label, sub: null };
  return { label: labels[effectiveRole] || effectiveRole, sub: null };
}

/** Colonnes de la grille Droits d'accès : standards puis profils maison ACTIFS. */
export function permissionColumns(editableRoles, labels, orgRoles) {
  return [
    ...editableRoles.map((role) => ({ key: role, role, code: null, label: labels[role] || role, sub: null, orgRole: null })),
    ...actifs(orgRoles).map((r) => ({
      key: r.code, role: r.base_role, code: r.code, label: r.label, sub: null, orgRole: r,
    })),
  ];
}
