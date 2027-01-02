/**
 * permissions.js - Arpet
 * ============================================================================
 * Système de permissions centralisé.
 * - computeEffectiveRole : calcule le rôle effectif depuis profile + membership
 * - buildPermissionMap : transforme les rows DB en lookup map
 * - hasPermission : check d'accès rapide
 * - Constantes ACTIONS / ROLE_LABELS pour l'écran des droits
 *
 * @version 1.0.0 - Sprint 7 — Droits & Accès
 * ============================================================================
 */

import { lirePortee, resolvePermission } from './permissionsRegistry.js';

// =============================================================================
// CONSTANTES
// =============================================================================

/** Rôles effectifs possibles */
export const EFFECTIVE_ROLES = ['org_admin', 'team_leader', 'commercial', 'technicien'];

/** Rôles éditables dans la matrice (org_admin a toujours tout) */
export const EDITABLE_ROLES = ['team_leader', 'commercial', 'technicien'];

/** Libellés des actions de la grille (les ressources portent le leur dans le registre). */
export const ACTIONS = [
  { key: 'view',     label: 'Voir' },
  { key: 'create',   label: 'Créer' },
  { key: 'edit',     label: 'Modifier' },
  { key: 'use',      label: 'Utiliser' },
  { key: 'assign',   label: 'Attribuer à un commercial' },
  { key: 'avant_pose', label: 'Voir avant la pose' },
  { key: 'receptionner', label: 'Passer en « Réceptionné »' },
  { key: 'chiffre',  label: 'Voir le chiffre programmé' },
  { key: 'journees', label: 'Organiser les journées' },
  { key: 'programmer', label: 'Programmer' },
  { key: 'certificats', label: 'Certificats au bureau' },
  { key: 'cloturer', label: 'Clôturer une intervention faite' },
  { key: 'marges',   label: 'Voir les marges' },
  { key: 'prix',     label: 'Forcer un prix, accorder une remise' },
  { key: 'emettre',  label: 'Facturer' },
  { key: 'encaisser', label: 'Marquer encaissé' },
  { key: 'mensualiser', label: 'Mensualiser un contrat' },
  { key: 'traiter',  label: 'Traiter les commandes' },
  { key: 'tournees', label: 'Gérer les tournées' },
  { key: 'gerer',    label: 'Créer et automatiser' },
  { key: 'deposer_large', label: 'Déposer pour un modèle ou une marque' },
  { key: 'delete',   label: 'Supprimer' },
];

/** Labels FR pour les rôles effectifs */
export const ROLE_LABELS = {
  org_admin: 'Administrateur',
  team_leader: 'Responsable',
  commercial: 'Commercial',
  technicien: 'Technicien',
};

/** Mapping rôle effectif → valeurs DB (app_role, business_role, membership.role) */
export const ROLE_DB_MAPPING = {
  org_admin:   { app_role: 'org_admin',   business_role: null,         membership_role: 'org_admin' },
  team_leader: { app_role: 'team_leader', business_role: null,         membership_role: 'team_leader' },
  commercial:  { app_role: 'user',        business_role: 'Commercial', membership_role: 'member' },
  technicien:  { app_role: 'user',        business_role: 'Technicien', membership_role: 'member' },
};

// =============================================================================
// EFFECTIVE ROLE
// =============================================================================

/**
 * Calcule le rôle effectif unique à partir du profil et du membership.
 * Ordre de priorité : org_admin > team_leader > commercial > technicien (default)
 *
 * @param {Object|null} profile - core.profiles row (app_role, business_role)
 * @param {Object|null} membership - core.organization_members row (role)
 * @returns {string} - 'org_admin' | 'team_leader' | 'commercial' | 'technicien'
 */
export function computeEffectiveRole(profile, membership) {
  const appRole = profile?.app_role;
  const businessRole = profile?.business_role;
  const membershipRole = membership?.role;

  // Admin
  if (appRole === 'org_admin' || membershipRole === 'org_admin') {
    return 'org_admin';
  }

  // Team leader
  if (appRole === 'team_leader' || membershipRole === 'team_leader') {
    return 'team_leader';
  }

  // Commercial (business_role discrimine parmi les users)
  if (
    businessRole &&
    typeof businessRole === 'string' &&
    businessRole.toLowerCase() === 'commercial'
  ) {
    return 'commercial';
  }

  // Default : technicien
  return 'technicien';
}

// =============================================================================
// PERMISSION MAP
// =============================================================================

/**
 * Transforme un array de rows DB en lookup map.
 * Clé : "role:resource:action" → portée ('aucun' | 'siens' | 'tous')
 *
 * @param {Array} rows - Rows depuis majordhome.role_permissions
 * @returns {Object} - Ex: { 'commercial:pipeline:view': 'siens', ... }
 */
export function buildPermissionMap(rows) {
  const map = {};
  for (const row of rows) {
    const key = `${row.role}:${row.resource}:${row.action}`;
    map[key] = lirePortee(row);
  }
  return map;
}

/**
 * Vérifie si un rôle a la permission pour une resource/action.
 * org_admin a TOUJOURS accès (hardcoded pour éviter un lock-out).
 *
 * @param {Object} permissionMap - Map issue de buildPermissionMap
 * @param {string} role - Rôle effectif
 * @param {string} resource - Ex: 'pipeline', 'clients'
 * @param {string} action - Ex: 'view', 'create', 'edit', 'delete'
 * @returns {boolean}
 */
export function hasPermission(permissionMap, role, resource, action, orgRoleCode = null) {
  // Délègue au registre : org_admin bypass, puis surcharge du profil maison (orgRoleCode),
  // puis surcharge per-org du rôle standard, puis défaut app-level.
  return resolvePermission(permissionMap, role, resource, action, orgRoleCode);
}
