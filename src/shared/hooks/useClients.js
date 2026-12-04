/**
 * useClients.js - Majord'home Artisan
 * ============================================================================
 * Hooks React pour la gestion des clients.
 * Utilise TanStack React Query pour le cache, la pagination et les mutations.
 *
 * @version 6.0.0 - Refonte : cacheKeys centralisées, usePaginatedList, useDebounce
 * @version 6.1.0 - P0.11 : propagation orgId dans toutes les cache keys
 * @version 6.2.0 - Contrat unique des mutations : mutateAsync REJETTE sur refus (cf. unwrapResult)
 * ============================================================================
 */

import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { clientsService } from '@services/clients.service';
import { equipmentsService } from '@services/equipments.service';
import { auditService } from '@services/audit.service';
import { buildKindsByClient, buildEquipmentLabelsByClient } from '@/lib/equipmentIcons';
import { unwrapResult } from '@/lib/serviceHelpers';
import { buildClientDuplicateProbe } from '@/lib/clientDuplicateMatch';
import { clientKeys, contractKeys, appointmentKeys, interventionKeys, equipmentDocumentKeys } from '@hooks/cacheKeys';
import { usePaginatedList } from '@hooks/usePaginatedList';
import { useDebounce } from '@hooks/useDebounce';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { pennylaneService } from '@services/pennylane.service';
import { changedPushableColumns } from '../../../supabase/functions/_shared/pennylaneIdentity.js';
import { toast } from 'sonner';

// Re-export for backward compatibility
export { clientKeys } from '@hooks/cacheKeys';

// ============================================================================
// CONSTANTES
// ============================================================================

const DEFAULT_LIMIT = 25;

// Contrat UNIQUE des mutations de ce fichier : `mutateAsync` résout avec la donnée
// et REJETTE sur refus (`unwrapResult`, cf. serviceHelpers). Corollaire côté
// appelant : try/catch + toast, jamais de lecture de `{ error }`.

const DEFAULT_FILTERS = {
  search: '',
  clientCategory: null,
  postalCode: null,
  city: null,
  hasContract: null,
  showArchived: false,
  onlyArchived: false,
  orderBy: 'display_name',
  ascending: true,
};

// ============================================================================
// HOOK PRINCIPAL - useClients (liste)
// ============================================================================

/**
 * Hook pour la liste des clients avec pagination et filtres
 *
 * @param {Object} options
 * @param {string} options.orgId - ID de l'organisation (requis)
 * @param {number} [options.limit=25] - Éléments par page
 */
export function useClients({ orgId, limit = DEFAULT_LIMIT } = {}) {
  const {
    items,
    totalCount,
    isLoading,
    loadingMore,
    error,
    hasMore,
    filters,
    setFilters,
    setSearch,
    loadMore,
    refresh,
    reset,
  } = usePaginatedList({
    queryKeyFn: (filters) => clientKeys.list(orgId, filters),
    fetchFn: (filters, limit, offset) =>
      clientsService.getClients({ orgId, ...filters, limit, offset }),
    enabled: !!orgId,
    defaultFilters: DEFAULT_FILTERS,
    limit,
    staleTime: 30_000,
  });

  return {
    clients: items,
    isLoading,
    loadingMore,
    error,
    totalCount,
    hasMore,
    filters,
    setFilters,
    setSearch,
    loadMore,
    refresh,
    reset,
  };
}

// ============================================================================
// HOOK - useClient (détail d'un client)
// ============================================================================

export function useClient(clientId) {
  const queryClient = useQueryClient();
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { settings } = useOrgSettings();
  const pennylaneEnabled = settings?.pennylane?.enabled === true;

  const {
    data: queryData,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: clientKeys.detail(orgId, clientId),
    queryFn: () => clientsService.getClientById(clientId),
    enabled: !!orgId && !!clientId,
    staleTime: 30_000,
    select: (result) => result?.data || null,
  });

  // Mutation de mise à jour
  // Synchro Pennylane (2026-10-11, bidirectionnelle par deltas) : après l'enregistrement, les
  // seules colonnes d'identité MODIFIÉES partent dans Pennylane (client ponté uniquement — sinon
  // l'edge répond not_mapped). La fiche MDH reste enregistrée quoi qu'il arrive ; un échec est
  // signalé et la saisie rejouée par le cron 15 min. Le contrat de la mutation est inchangé :
  // elle résout sur l'enregistrement MDH, le push suit sans bloquer.
  const updateMutation = useMutation({
    onMutate: () => ({
      before: queryClient.getQueryData(clientKeys.detail(orgId, clientId))?.data ?? null,
      editedAt: new Date().toISOString(),
    }),
    mutationFn: (updates) => unwrapResult(clientsService.updateClient(clientId, updates)),
    onSuccess: (updated, _updates, context) => {
      if (updated) {
        queryClient.setQueryData(clientKeys.detail(orgId, clientId), (old) => ({
          ...old,
          data: { ...(old?.data || {}), ...updated },
        }));
        queryClient.invalidateQueries({ queryKey: clientKeys.lists(orgId) });
      }
      if (!pennylaneEnabled || !updated || !context?.before) return;
      const columns = changedPushableColumns(context.before, updated);
      if (columns.length === 0) return;
      pennylaneService
        .pushClientIdentity(orgId, clientId, columns, context.editedAt)
        .then(({ error }) => {
          if (error) {
            toast.warning('Fiche enregistrée — Pennylane non mis à jour', {
              description: `${error.message} Nouvel essai automatique dans les 15 min.`,
            });
          }
        });
    },
  });

  // Mutation d'archivage
  const archiveMutation = useMutation({
    mutationFn: () => unwrapResult(clientsService.archiveClient(clientId)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.detail(orgId, clientId) });
      queryClient.invalidateQueries({ queryKey: clientKeys.lists(orgId) });
      queryClient.invalidateQueries({ queryKey: clientKeys.stats(orgId) });
    },
  });

  // Mutation de désarchivage
  const unarchiveMutation = useMutation({
    mutationFn: () => unwrapResult(clientsService.unarchiveClient(clientId)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.detail(orgId, clientId) });
      queryClient.invalidateQueries({ queryKey: clientKeys.lists(orgId) });
      queryClient.invalidateQueries({ queryKey: clientKeys.stats(orgId) });
    },
  });

  // Mutation hard delete (org_admin only) — god mode, nettoyage de base.
  // Supprime contrats/interventions/certificats + détache leads/RDV → invalidation croisée large.
  const hardDeleteMutation = useMutation({
    mutationFn: () => unwrapResult(clientsService.hardDeleteClient(clientId)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: contractKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: interventionKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: appointmentKeys.all(orgId) });
    },
  });

  return {
    client: queryData,
    isLoading,
    error: error || queryData?.error,
    updateClient: updateMutation.mutateAsync,
    isUpdating: updateMutation.isPending,
    archiveClient: archiveMutation.mutateAsync,
    isArchiving: archiveMutation.isPending,
    unarchiveClient: unarchiveMutation.mutateAsync,
    isUnarchiving: unarchiveMutation.isPending,
    hardDeleteClient: hardDeleteMutation.mutateAsync,
    isHardDeleting: hardDeleteMutation.isPending,
    refresh: refetch,
  };
}

// ============================================================================
// HOOK - useClientEquipments
// ============================================================================

export function useClientEquipments(clientId) {
  const queryClient = useQueryClient();
  const { organization } = useAuth();
  const orgId = organization?.id;

  const {
    data: equipments,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: clientKeys.equipments(orgId, clientId),
    queryFn: async () => {
      const { data, error } = await clientsService.getClientEquipments(clientId);
      if (error) throw error;
      return data || [];
    },
    enabled: !!orgId && !!clientId,
    staleTime: 60_000,
  });

  const addMutation = useMutation({
    mutationFn: (equipmentData) => unwrapResult(clientsService.addEquipment(clientId, equipmentData)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.equipments(orgId, clientId) });
      queryClient.invalidateQueries({ queryKey: clientKeys.detail(orgId, clientId) });
      // Invalider aussi le cache contrats (liaison contract_equipments)
      queryClient.invalidateQueries({ queryKey: contractKeys.all(orgId) });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ equipmentId, updates }) => unwrapResult(clientsService.updateEquipment(equipmentId, updates)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.equipments(orgId, clientId) });
      // marque / modèle changés : les documents de modèle et de marque de la carte ne sont plus les mêmes
      queryClient.invalidateQueries({ queryKey: equipmentDocumentKeys.all(orgId) });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (equipmentId) => unwrapResult(clientsService.deleteEquipment(equipmentId)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: clientKeys.equipments(orgId, clientId) });
      queryClient.invalidateQueries({ queryKey: clientKeys.detail(orgId, clientId) });
    },
  });

  return {
    equipments: equipments || [],
    isLoading,
    error,
    addEquipment: addMutation.mutateAsync,
    updateEquipment: (equipmentId, updates) => updateMutation.mutateAsync({ equipmentId, updates }),
    deleteEquipment: deleteMutation.mutateAsync,
    isAdding: addMutation.isPending,
    isUpdating: updateMutation.isPending,
    isDeleting: deleteMutation.isPending,
    refresh: refetch,
  };
}

// ============================================================================
// HOOK - useClientEquipmentKinds (icônes bûche/flamme/flocon par client)
// ============================================================================

/**
 * Charge en 1 requête les équipements de l'org (vue majordhome_client_equipment_kinds)
 * et les classe en kinds visuels par client (src/lib/equipmentIcons.js).
 * Consommé par EquipmentKindIcons — appelé depuis chaque carte : React Query
 * dédoublonne (une seule requête par org, cache 5 min).
 *
 * @returns {{ kindsByClientId: Map<string, Array<{kind: string, label: string}>>|undefined, isLoading: boolean }}
 */
export function useClientEquipmentKinds() {
  const { organization } = useAuth();
  const orgId = organization?.id;

  const { data: kindsByClientId, isLoading } = useQuery({
    queryKey: clientKeys.equipmentKinds(orgId),
    queryFn: async () => {
      const { data, error } = await equipmentsService.getEquipmentKindsByOrg(orgId);
      if (error) throw error;
      return data || [];
    },
    select: buildKindsByClient,
    enabled: !!orgId,
    staleTime: 5 * 60_000,
  });

  return { kindsByClientId, isLoading };
}

/**
 * Libellés d'équipement par client (impression du planning) — même requête et
 * même cache que `useClientEquipmentKinds`, projection différente : TOUS les
 * équipements, pas seulement ceux qui ont une icône.
 */
export function useClientEquipmentLabels() {
  const { organization } = useAuth();
  const orgId = organization?.id;

  const { data: labelsByClientId } = useQuery({
    queryKey: clientKeys.equipmentKinds(orgId),
    queryFn: async () => {
      const { data, error } = await equipmentsService.getEquipmentKindsByOrg(orgId);
      if (error) throw error;
      return data || [];
    },
    select: buildEquipmentLabelsByClient,
    enabled: !!orgId,
    staleTime: 5 * 60_000,
  });

  return { labelsByClientId };
}

// ============================================================================
// HOOK - usePricingEquipmentTypes
// ============================================================================

export function usePricingEquipmentTypes() {
  const { organization } = useAuth();
  const orgId = organization?.id;

  const {
    data,
    isLoading,
    error,
  } = useQuery({
    queryKey: clientKeys.pricingTypes(orgId),
    queryFn: async () => {
      const { data, error } = await clientsService.getPricingEquipmentTypes(orgId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId,
    staleTime: 10 * 60 * 1000, // 10 min — données quasi-statiques
  });

  return { equipmentTypes: data || [], isLoading, error };
}

// ============================================================================
// HOOK - useClientActivities (timeline)
// ============================================================================

export function useClientActivities(clientId) {
  const { organization } = useAuth();
  const orgId = organization?.id;

  const {
    data: activities,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: clientKeys.activities(orgId, clientId),
    queryFn: async () => {
      const { data, error } = await clientsService.getClientActivities(clientId);
      if (error) throw error;
      return data || [];
    },
    enabled: !!orgId && !!clientId,
    staleTime: 15_000, // 15s - timeline change souvent
  });

  return {
    activities: activities || [],
    isLoading,
    error,
    refresh: refetch,
  };
}

// ============================================================================
// HOOK - useClientAuditTrail (mouchard : écritures sur la fiche client)
// ============================================================================

/**
 * Lignes brutes du journal d'audit d'une fiche client : la fiche, ses équipements, son
 * contrat, ses RDV (vue `majordhome_audit_log`, rattachement par `client_id`).
 * Mise en forme côté appelant via `buildAuditEntry` (src/lib/auditTrail.js).
 * Toute écriture sous `clientKeys.all` (fiche, équipement, contrat) relance la lecture.
 */
export function useClientAuditTrail(clientId, autresIds = []) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  // Fiches absorbées par une fusion : leur historique suit la fiche qui reste.
  const autres = [...new Set(autresIds.filter((x) => x && x !== clientId))].sort();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: autres.length ? [...clientKeys.audit(orgId, clientId), autres] : clientKeys.audit(orgId, clientId),
    queryFn: async () => {
      const { data: result, error: err } = await auditService.getForClient(orgId, [clientId, ...autres]);
      if (err) throw err;
      return result;
    },
    enabled: !!orgId && !!clientId,
    staleTime: 0,
  });

  return { rows: data?.rows || [], truncated: !!data?.truncated, isLoading, error, refresh: refetch };
}

// ============================================================================
// HOOK - useClientStats
// ============================================================================

export function useClientStats(orgId) {
  const {
    data: stats,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: clientKeys.stats(orgId),
    queryFn: async () => {
      const { data, error } = await clientsService.getClientStats(orgId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId,
    staleTime: 60_000, // 1min
  });

  return {
    stats,
    isLoading,
    error,
    refresh: refetch,
  };
}

// ============================================================================
// HOOK - useClientSearch (autocomplete)
// ============================================================================

export function useClientSearch(orgId, { debounceMs = 300, minChars = 2 } = {}) {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query, debounceMs);

  const { data: results, isLoading: searching, error } = useQuery({
    queryKey: clientKeys.search(orgId, debouncedQuery),
    queryFn: async () => {
      const { data, error } = await clientsService.searchClients(orgId, debouncedQuery);
      if (error) throw error;
      return data || [];
    },
    enabled: !!orgId && debouncedQuery.length >= minChars,
    staleTime: 10_000,
  });

  const search = useCallback((newQuery) => setQuery(newQuery), []);
  const clear = useCallback(() => {
    setQuery('');
  }, []);

  return {
    query,
    results: results || [],
    searching,
    // Recherche en échec : à dire à l'écran, des résultats vides ne veulent pas dire « personne ».
    error: error || null,
    search,
    clear,
  };
}

// ============================================================================
// HOOK - useDuplicateCheck (filet anti-doublon en direct pendant la saisie)
// ============================================================================

/**
 * @param {string} orgId
 * @param {{phone?: string, email?: string, firstName?: string, lastName?: string, postalCode?: string}} fields
 * @returns {{ duplicates: Array, isChecking: boolean }} candidats annotés (matchReasons, isStrong)
 */
export function useDuplicateCheck(orgId, fields) {
  const { phone = '', email = '', firstName = '', lastName = '', postalCode = '' } = fields || {};
  const debounced = useDebounce(JSON.stringify([phone, email, firstName, lastName, postalCode]), 500);
  const [dPhone, dEmail, dFirst, dLast, dPostal] = JSON.parse(debounced);
  const probe = buildClientDuplicateProbe({ phone: dPhone, email: dEmail, firstName: dFirst, lastName: dLast, postalCode: dPostal });

  const { data: duplicates, isLoading } = useQuery({
    queryKey: clientKeys.duplicates(orgId, debounced),
    queryFn: async () => {
      const { data, error } = await clientsService.findPotentialDuplicates({
        orgId, phone: dPhone, email: dEmail, firstName: dFirst, lastName: dLast, postalCode: dPostal,
      });
      if (error) throw error;
      return data;
    },
    enabled: !!orgId && !!probe,
    staleTime: 15_000,
  });

  return { duplicates: probe ? duplicates || [] : [], isChecking: !!probe && isLoading };
}

// ============================================================================
// HOOK - useLinkedClients (propriétaire / locataire)
// ============================================================================

export function useLinkedClients(clientId, orgId) {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: clientKeys.linked(orgId, clientId),
    queryFn: async () => {
      const { data, error } = await clientsService.getLinkedClients(clientId, orgId);
      if (error) throw error;
      return data;
    },
    enabled: !!clientId && !!orgId,
    staleTime: 30_000,
  });

  const invalidateLinked = useCallback((ids) => {
    ids.forEach(id => {
      if (id) queryClient.invalidateQueries({ queryKey: clientKeys.linked(orgId, id) });
    });
    queryClient.invalidateQueries({ queryKey: clientKeys.details(orgId) });
  }, [queryClient, orgId]);

  const linkMutation = useMutation({
    mutationFn: ({ tenantId, ownerId }) => unwrapResult(clientsService.linkClientAsOwner(tenantId, ownerId)),
    onSuccess: (_, { tenantId, ownerId }) => invalidateLinked([tenantId, ownerId]),
  });

  const unlinkMutation = useMutation({
    mutationFn: (targetClientId) => unwrapResult(clientsService.unlinkClient(targetClientId)),
    onSuccess: () => invalidateLinked([clientId, data?.owner?.id]),
  });

  return {
    owner: data?.owner || null,
    tenants: data?.tenants || [],
    isLoading,
    linkClient: linkMutation.mutateAsync,
    unlinkClient: unlinkMutation.mutateAsync,
    isLinking: linkMutation.isPending,
    isUnlinking: unlinkMutation.isPending,
  };
}

// ============================================================================
// EXPORTS
// ============================================================================

export default useClients;
