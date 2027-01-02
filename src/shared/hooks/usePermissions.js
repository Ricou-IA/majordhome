/**
 * usePermissions.js - Arpet
 * ============================================================================
 * Hooks React Query pour le système de permissions.
 *
 * - usePermissions(orgId) : charge la permission map depuis la DB
 * - useCanAccess() : can(resource, action) et portee(resource, action)
 * - useOrgMembers(orgId) : liste des membres pour la gestion d'équipe
 * - useHistoriqueDroits(orgId, limite) : qui a changé quel droit
 *
 * @version 1.0.0 - Sprint 7 — Droits & Accès
 * ============================================================================
 */

import { useCallback } from 'react';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { permissionsService } from '@services/permissions.service';
import { unwrapResult } from '@lib/serviceHelpers';
import { buildPermissionMap } from '@lib/permissions';
import { autorise, resoudrePortee } from '@lib/permissionsRegistry';
import { ressourceOuverte } from '@lib/modules';
import { permissionKeys, appointmentKeys } from '@hooks/cacheKeys';
import { useOrgSettings } from '@hooks/useOrgSettings';

// Re-export for backward compatibility
export { permissionKeys } from '@hooks/cacheKeys';

// =============================================================================
// HOOKS
// =============================================================================

/**
 * Charge la matrice de permissions pour une organisation.
 * Retourne un permissionMap (lookup rapide) + les rows brutes.
 *
 * @param {string} orgId - core.organizations.id
 */
export function usePermissions(orgId) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: permissionKeys.org(orgId),
    queryFn: async () => {
      const { data: rows, error: fetchError } = await permissionsService.getPermissions(orgId);
      if (fetchError) throw fetchError;
      return {
        rows: rows || [],
        map: buildPermissionMap(rows || []),
      };
    },
    enabled: !!orgId,
    staleTime: 5 * 60_000, // 5 min — les permissions changent rarement
  });

  return {
    permissionMap: data?.map || {},
    permissionRows: data?.rows || [],
    isLoading,
    error,
    refetch,
  };
}

/**
 * Droits de la personne connectée.
 *   can('devis', 'create')        → oui / non (« view » : dès qu'on voit quelque chose)
 *   portee('pipeline', 'view')    → 'aucun' | 'siens' | 'tous'
 * Pour un objet précis (ce lead, ce chantier) : `useDroits(resource).peut(action, estLeMien)`.
 */
export function useCanAccess() {
  const { effectiveRole, orgRole, organization } = useAuth();
  const { permissionMap, isLoading } = usePermissions(organization?.id);
  const { settings } = useOrgSettings();
  const orgRoleCode = orgRole?.code || null;

  const portee = useCallback(
    (resource, action) => {
      // Contrats et SAV : aucun droit sans le module Entretiens, même pour l'administrateur.
      if (!ressourceOuverte(settings, resource)) return 'aucun';
      // Pendant le chargement, org_admin a toujours accès, les autres non
      if (isLoading) return effectiveRole === 'org_admin' ? 'tous' : 'aucun';
      return resoudrePortee(permissionMap, effectiveRole, resource, action, orgRoleCode);
    },
    [permissionMap, effectiveRole, orgRoleCode, isLoading, settings]
  );
  const can = useCallback((resource, action) => autorise(portee(resource, action), action), [portee]);

  return { can, portee, effectiveRole, orgRole, permissionsLoading: isLoading };
}

/**
 * Régler les droits d'un profil (écran « Droits d'accès »). L'affichage suit tout de suite ;
 * un refus de la base remet l'état réel et rejette (l'appelant fait try/catch + toast).
 * @param {string} orgId
 */
export function useReglerDroits(orgId) {
  const queryClient = useQueryClient();
  const cle = permissionKeys.org(orgId);
  const cleRegler = [...cle, 'regler'];
  const relire = () => queryClient.invalidateQueries({ queryKey: cle });

  const reglerMutation = useMutation({
    // Deux clics rapprochés : affichés aussitôt, écrits l'un après l'autre, relus une fois à la fin.
    mutationKey: cleRegler,
    scope: { id: cleRegler.join(':') },
    mutationFn: ({ role, reglages }) => unwrapResult(permissionsService.reglerDroits(orgId, role, reglages)),
    onMutate: async ({ role, reglages }) => {
      await queryClient.cancelQueries({ queryKey: cle });
      queryClient.setQueryData(cle, (avant) => {
        if (!avant) return avant;
        const touche = (l) => l.role === role && reglages.some((r) => r.resource === l.resource && r.action === l.action);
        const rows = [
          ...avant.rows.filter((l) => !touche(l)),
          ...reglages.map((r) => ({
            org_id: orgId, role, resource: r.resource, action: r.action,
            allowed: r.portee !== 'aucun', portee: r.portees && r.portee !== 'aucun' ? r.portee : null,
          })),
        ];
        return { rows, map: buildPermissionMap(rows) };
      });
    },
    onSettled: () => (queryClient.isMutating({ mutationKey: cleRegler }) === 1 ? relire() : undefined),
  });
  const origineMutation = useMutation({
    mutationFn: (role) => unwrapResult(permissionsService.remettreOrigine(orgId, role)),
    onSettled: relire,
  });

  return {
    regler: reglerMutation.mutateAsync,
    remettreOrigine: origineMutation.mutateAsync,
    remiseEnCours: origineMutation.isPending,
  };
}

/**
 * Historique des changements de droits, le plus récent d'abord (administrateur seul, tenu par la base).
 * Relu à chaque ouverture : un réglage peut venir d'être fait dans l'onglet voisin.
 * @param {string} orgId
 * @param {number} limite  lignes demandées
 */
export function useHistoriqueDroits(orgId, limite) {
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: permissionKeys.historique(orgId, limite),
    queryFn: () => unwrapResult(permissionsService.getHistorique(orgId, limite)),
    enabled: !!orgId,
    staleTime: 0,
    placeholderData: keepPreviousData, // « plus anciens » allonge la liste sans la vider
  });
  return { lignes: data?.lignes || [], encore: data?.encore === true, isLoading, isFetching, error };
}

/**
 * Charge les membres Auth de l'organisation (core.organization_members + profils).
 *
 * @param {string} orgId - core.organizations.id
 */
export function useOrgMembers(orgId) {
  const queryClient = useQueryClient();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: permissionKeys.members(orgId),
    queryFn: async () => {
      const { data: members, error: fetchError } = await permissionsService.getOrgMembers(orgId);
      if (fetchError) throw fetchError;
      return members || [];
    },
    enabled: !!orgId,
    staleTime: 60_000, // 1 min
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ userId, appRole, businessRole, membershipRole }) =>
      permissionsService.updateMemberRole(orgId, userId, appRole, businessRole, membershipRole),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: permissionKeys.members(orgId) });
      // Le rôle planning a pu être resynchronisé → recharger les ressources planning
      queryClient.invalidateQueries({ queryKey: appointmentKeys.teamMembers(orgId) });
    },
  });

  const inviteMemberMutation = useMutation({
    mutationFn: ({ email, password, fullName, effectiveRole }) =>
      permissionsService.inviteMember({ email, password, fullName, orgId, effectiveRole }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: permissionKeys.members(orgId) });
    },
  });

  // Mot de passe provisoire (org_admin) : rien à invalider, aucune donnée lue ne change.
  const resetPasswordMutation = useMutation({
    mutationFn: ({ userId, password }) =>
      unwrapResult(permissionsService.resetMemberPassword({ orgId, userId, password })),
  });

  return {
    members: data || [],
    isLoading,
    error,
    refetch,
    updateRole: updateRoleMutation.mutateAsync,
    isUpdatingRole: updateRoleMutation.isPending,
    inviteMember: inviteMemberMutation.mutateAsync,
    isInviting: inviteMemberMutation.isPending,
    resetMemberPassword: resetPasswordMutation.mutateAsync,
    isResettingPassword: resetPasswordMutation.isPending,
  };
}

