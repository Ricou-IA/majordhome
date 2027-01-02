/**
 * permissions.service.js - Arpet
 * ============================================================================
 * Service CRUD pour la gestion des permissions (role_permissions table)
 * et des membres de l'organisation.
 *
 * @version 1.0.0 - Sprint 7 — Droits & Accès
 * ============================================================================
 */

import { supabase } from '@lib/supabaseClient';
import { withErrorHandling, edgeFunctionErrorMessage } from '@lib/serviceHelpers';

// =============================================================================
// SERVICE
// =============================================================================

export const permissionsService = {
  // ===========================================================================
  // PERMISSIONS
  // ===========================================================================

  /**
   * Récupère toutes les permissions d'une organisation
   * @param {string} orgId - core.organizations.id
   * @returns {Promise<{data: Array|null, error: Error|null}>}
   */
  async getPermissions(orgId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_role_permissions')
        .select('*')
        .eq('org_id', orgId)
        .order('resource')
        .order('action');
      if (error) throw error;
      return data;
    }, 'permissions.getPermissions');
  },

  /**
   * Règle un ou plusieurs droits d'un profil (administrateur seul, contrôlé par la base).
   * @param {string} orgId
   * @param {string} role rôle standard ou code d'un profil maison
   * @param {Array<{ resource: string, action: string, portee: 'aucun'|'siens'|'tous', portees: boolean }>} reglages
   *   `portees` = l'action accepte « les siens » (sinon la portée ne s'enregistre pas)
   */
  async reglerDroits(orgId, role, reglages) {
    return withErrorHandling(async () => {
      // majordhome non exposé via PostgREST → écriture par RPC SECURITY DEFINER
      for (const r of reglages) {
        const allowed = r.portee !== 'aucun';
        const { error } = await supabase.rpc('org_upsert_role_permission', {
          p_org_id: orgId, p_role: role, p_resource: r.resource, p_action: r.action,
          p_allowed: allowed, p_portee: allowed && r.portees ? r.portee : null,
        });
        if (error) throw error;
      }
      return reglages.length;
    }, 'permissions.reglerDroits');
  },

  /** « Revenir aux droits d'origine » : retire les réglages d'un profil. Rend leur nombre. */
  async remettreOrigine(orgId, role) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase.rpc('org_role_permissions_reset', { p_org_id: orgId, p_role: role });
      if (error) throw error;
      return data;
    }, 'permissions.remettreOrigine');
  },

  /**
   * Journal des changements de droits, le plus récent d'abord. Une ligne de plus que demandé dit s'il en reste.
   * @returns {Promise<{ data: { lignes: Array, encore: boolean }|null, error: Error|null }>}
   */
  async getHistorique(orgId, limite) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_droits_historique')
        .select('*')
        .eq('org_id', orgId)
        .order('id', { ascending: false })
        .limit(limite + 1);
      if (error) throw error;
      return { lignes: (data || []).slice(0, limite), encore: (data || []).length > limite };
    }, 'permissions.getHistorique');
  },

  // ===========================================================================
  // MEMBRES DE L'ORG
  // ===========================================================================

  /**
   * Récupère les membres de l'organisation avec leurs profils
   * @param {string} orgId - core.organizations.id
   * @returns {Promise<{data: Array|null, error: Error|null}>}
   */
  async getOrgMembers(orgId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('organization_members')
        .select('*')
        .eq('org_id', orgId)
        .eq('status', 'active');
      if (error) throw error;

      if (data?.length > 0) {
        const userIds = data.map((m) => m.user_id);
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id, full_name, email, avatar_url, app_role, business_role')
          .in('id', userIds);

        if (profiles) {
          const profileMap = Object.fromEntries(profiles.map(p => [p.id, p]));
          for (const member of data) {
            member.profile = profileMap[member.user_id] || null;
          }
        }
      }
      return data;
    }, 'permissions.getOrgMembers');
  },

  /**
   * Invite un nouveau membre dans l'organisation via l'Edge Function create-user.
   * Mappe le rôle effectif vers les valeurs DB (app_role + business_role).
   *
   * @param {Object} params
   * @param {string} params.email
   * @param {string} params.password
   * @param {string} params.fullName
   * @param {string} params.orgId - core.organizations.id
   * @param {string} params.effectiveRole - 'org_admin' | 'team_leader' | 'commercial' | 'technicien'
   * @returns {Promise<{data: Object|null, error: Error|null}>}
   */
  async inviteMember({ email, password, fullName, orgId, effectiveRole }) {
    return withErrorHandling(async () => {
      const { ROLE_DB_MAPPING } = await import('@lib/permissions');
      const mapping = ROLE_DB_MAPPING[effectiveRole];
      if (!mapping) throw new Error(`Rôle inconnu : ${effectiveRole}`);

      const { data, error } = await supabase.functions.invoke('create-user', {
        body: {
          email: email.trim(), password, fullName: fullName.trim(),
          orgId, appRole: mapping.app_role, businessRole: mapping.business_role,
        },
      });
      // Non-2xx → le message de l'edge est dans error.context, pas dans error.message
      if (error) throw new Error(await edgeFunctionErrorMessage(error));
      if (data?.error) throw new Error(data.error);
      return data;
    }, 'permissions.inviteMember');
  },

  /**
   * Pose un mot de passe provisoire sur un membre de l'org (edge `member-reset-password`,
   * org_admin only, cible recoupée dans core.organization_members côté serveur).
   * Le mot de passe transite une fois vers l'edge : jamais stocké, jamais journalisé.
   * @param {Object} params
   * @param {string} params.orgId - core.organizations.id
   * @param {string} params.userId - auth user id du membre
   * @param {string} params.password
   * @returns {Promise<{data: {success: boolean}|null, error: Error|null}>}
   */
  async resetMemberPassword({ orgId, userId, password }) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase.functions.invoke('member-reset-password', {
        body: { org_id: orgId, user_id: userId, password },
      });
      if (error) throw new Error(await edgeFunctionErrorMessage(error));
      if (data?.error) throw new Error(data.error);
      return data;
    }, 'permissions.resetMemberPassword');
  },

  /**
   * Change le rôle d'un membre via la RPC sécurisée
   * @param {string} orgId
   * @param {string} userId
   * @param {string} appRole - 'org_admin' | 'team_leader' | 'user'
   * @param {string|null} businessRole - 'Commercial' | 'Technicien' | null
   * @param {string} membershipRole - 'org_admin' | 'team_leader' | 'member'
   * @returns {Promise<{error: Error|null}>}
   */
  async updateMemberRole(orgId, userId, appRole, businessRole, membershipRole) {
    return withErrorHandling(async () => {
      const { error } = await supabase.rpc('update_member_role', {
        p_org_id: orgId, p_user_id: userId, p_app_role: appRole,
        p_business_role: businessRole, p_membership_role: membershipRole,
      });
      if (error) throw error;

      // La place au planning (team_members.role) ne suit plus le rôle : elle se règle sur la fiche du membre.

      return null;
    }, 'permissions.updateMemberRole');
  },
};

export default permissionsService;
