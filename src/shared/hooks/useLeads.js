/**
 * useLeads.js - Arpet
 * ============================================================================
 * Hooks React Query pour la gestion des leads du pipeline commercial.
 *
 * @version 1.0.0 - Sprint 4 Pipeline Commercial
 * @version 1.1.0 - Contrat unique des mutations : mutateAsync résout avec la
 *   donnée et REJETTE sur refus (unwrapResult) — l'appelant fait try/catch +
 *   toast, jamais de lecture de { error }.
 * ============================================================================
 */

import { useState, useCallback, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { leadsService } from '@services/leads.service';
import { auditService } from '@services/audit.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { leadKeys, clientKeys, appointmentKeys, kanbanCardKeys, chantierKeys, interventionKeys, metaAdsKeys } from '@hooks/cacheKeys';
import { useAuth } from '@contexts/AuthContext';
import { useDroits } from '@hooks/useDroits';

// Re-export for backward compatibility
export { leadKeys } from '@hooks/cacheKeys';

// ============================================================================
// HOOK - useLeads (liste paginée avec filtres)
// ============================================================================

/**
 * Hook pour la liste des leads avec filtres et pagination
 *
 * @param {Object} options
 * @param {string} options.orgId - ID core.organizations
 * @param {number} options.limit - Nombre par page (défaut 25)
 *
 * @example
 * const { leads, isLoading, filters, setFilters, loadMore, hasMore } = useLeads({ orgId });
 */
export function useLeads({ orgId, limit = 25 } = {}) {
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [allLeads, setAllLeads] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [filters, setFiltersState] = useState({
    search: '',
    statusId: null,
    sourceId: null,
    assignedUserId: null,
    dateFrom: null,
    dateTo: null,
    orderBy: 'created_date',
    ascending: false,
  });

  const {
    data,
    isLoading,
    error,
    isFetching,
  } = useQuery({
    queryKey: leadKeys.list(orgId, { ...filters, offset, limit }),
    queryFn: async () => {
      const result = await leadsService.getLeads({
        orgId,
        filters,
        limit,
        offset,
      });
      return result;
    },
    enabled: !!orgId,
    staleTime: 15_000,
    keepPreviousData: true,
    onSuccess: (result) => {
      if (!result?.data) return;
      if (offset === 0) {
        setAllLeads(result.data);
      } else {
        setAllLeads(prev => [...prev, ...result.data]);
      }
      setTotalCount(result.count || 0);
    },
  });

  // Mise à jour des filtres (reset la pagination)
  const setFilters = useCallback((newFilters) => {
    setFiltersState(prev => {
      const updated = typeof newFilters === 'function' ? newFilters(prev) : { ...prev, ...newFilters };
      return updated;
    });
    setOffset(0);
    setAllLeads([]);
  }, []);

  // Recherche
  const setSearch = useCallback((search) => {
    setFilters(prev => ({ ...prev, search }));
  }, [setFilters]);

  // Reset filtres
  const resetFilters = useCallback(() => {
    setFiltersState({
      search: '',
      statusId: null,
      sourceId: null,
      assignedUserId: null,
      dateFrom: null,
      dateTo: null,
      orderBy: 'created_date',
      ascending: false,
    });
    setOffset(0);
    setAllLeads([]);
  }, []);

  // Charger plus
  const loadMore = useCallback(() => {
    setOffset(prev => prev + limit);
  }, [limit]);

  // Refresh complet
  const refresh = useCallback(() => {
    setOffset(0);
    setAllLeads([]);
    queryClient.invalidateQueries({ queryKey: leadKeys.lists(orgId) });
  }, [queryClient, orgId]);

  const leads = allLeads.length > 0 ? allLeads : (data?.data || []);
  const hasMore = leads.length < totalCount;

  return {
    leads,
    totalCount,
    isLoading: isLoading && offset === 0,
    loadingMore: isFetching && offset > 0,
    hasMore,
    error,
    filters,
    setFilters,
    setSearch,
    resetFilters,
    loadMore,
    refresh,
  };
}

// ============================================================================
// HOOK - useLead (détail d'un lead)
// ============================================================================

/**
 * Hook pour un lead spécifique
 */
export function useLead(leadId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: lead,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: leadKeys.detail(orgId, leadId),
    queryFn: () => leadsService.getLeadById(leadId),
    enabled: !!orgId && !!leadId,
    staleTime: 30_000,
    select: (result) => result?.data || null,
  });

  return {
    lead,
    isLoading,
    error,
    refresh: refetch,
  };
}

// ============================================================================
// HOOK - useLeadActivities (timeline)
// ============================================================================

/**
 * Hook pour les activités d'un lead
 */
export function useLeadActivities(leadId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: activities,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: leadKeys.activities(orgId, leadId),
    queryFn: () => leadsService.getLeadActivities(leadId),
    enabled: !!orgId && !!leadId,
    staleTime: 15_000,
    select: (result) => result?.data || [],
  });

  return {
    activities: activities || [],
    isLoading,
    error,
    refresh: refetch,
  };
}

// ============================================================================
// HOOK - useLeadAuditTrail (mouchard : écritures sur le lead ET ses RDV)
// ============================================================================

/**
 * Lignes brutes du journal d'audit rattachées à un lead (fiche + RDV liés).
 * Mise en forme côté appelant via `buildAuditEntry` (src/lib/auditTrail.js).
 * staleTime 0 : chaque ouverture de fiche relit le journal — une modification
 * faite depuis le planning n'invalide pas la famille `leads`.
 */
export function useLeadAuditTrail(leadId) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: leadKeys.audit(orgId, leadId),
    queryFn: () => auditService.getForLead(orgId, leadId),
    enabled: !!orgId && !!leadId,
    staleTime: 0,
    select: (result) => result?.data || [],
  });

  return { rows: data || [], isLoading, error, refresh: refetch };
}

// ============================================================================
// HOOK - useLeadSources (données de référence)
// ============================================================================

export function useLeadSources() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: sources,
    isLoading,
    error,
  } = useQuery({
    queryKey: leadKeys.sources(orgId),
    queryFn: () => leadsService.getSources(),
    enabled: !!orgId,
    staleTime: 5 * 60_000, // 5 minutes
    select: (result) => result?.data || [],
  });

  return { sources: sources || [], isLoading, error };
}

// ============================================================================
// HOOK - useLeadStatuses (données de référence)
// ============================================================================

export function useLeadStatuses() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const {
    data: statuses,
    isLoading,
    error,
  } = useQuery({
    queryKey: leadKeys.statuses(orgId),
    queryFn: () => leadsService.getStatuses(),
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    select: (result) => result?.data || [],
  });

  return { statuses: statuses || [], isLoading, error };
}

// ============================================================================
// HOOK - useLeadCommercials (assignation)
// ============================================================================

export function useLeadCommercials(orgId) {
  const {
    data: commercials,
    isLoading,
    error,
  } = useQuery({
    queryKey: leadKeys.commercials(orgId),
    queryFn: () => leadsService.getCommercials(orgId),
    staleTime: 5 * 60_000,
    enabled: !!orgId,
    select: (result) => result?.data || [],
  });

  return { commercials: commercials || [], isLoading, error };
}

/**
 * Mutation : inscrit / retire un membre de la liste des commerciaux assignables
 * (Settings → Équipe, case « Commercial »). org_admin only côté RPC.
 */
export function useSetLeadCommercial(orgId) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ userId, active }) =>
      unwrapResult(leadsService.setCommercialForUser({ coreOrgId: orgId, userId, active })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leadKeys.commercials(orgId) });
      queryClient.invalidateQueries({ queryKey: metaAdsKeys.commercials(orgId) });
    },
  });
  return { setCommercial: mutation.mutateAsync, isSaving: mutation.isPending };
}

// ============================================================================
// HOOK - useLeadMutations
// ============================================================================

/**
 * Hook regroupant toutes les mutations leads
 */
export function useLeadMutations() {
  const queryClient = useQueryClient();
  const { organization } = useAuth();
  const orgId = organization?.id;

  // Le board du pipeline place ses cartes depuis majordhome_kanban_cards (famille
  // kanbanCardKeys), pas depuis la liste des leads : sans cette invalidation, un
  // changement de statut validé restait invisible jusqu'au F5 (2026-10-11).
  const invalidateLeads = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: leadKeys.all(orgId) });
    queryClient.invalidateQueries({ queryKey: kanbanCardKeys.all(orgId) });
  }, [queryClient, orgId]);

  // Créer un lead
  const createMutation = useMutation({
    mutationFn: (data) => unwrapResult(leadsService.createLead(data)),
    onSuccess: invalidateLeads,
  });

  // Mettre à jour un lead
  const updateMutation = useMutation({
    mutationFn: ({ leadId, updates }) => unwrapResult(leadsService.updateLead(leadId, updates)),
    onSuccess: invalidateLeads,
  });

  // Soft delete un lead
  const deleteMutation = useMutation({
    mutationFn: (leadId) => unwrapResult(leadsService.softDeleteLead(leadId)),
    onSuccess: invalidateLeads,
  });

  // Hard delete un lead (org_admin only) — supprime aussi RDV + cascade FK
  const hardDeleteMutation = useMutation({
    mutationFn: (leadId) => unwrapResult(leadsService.hardDeleteLead(leadId)),
    onSuccess: () => {
      invalidateLeads();
      // Le RDV lié est supprimé côté DB → invalider le cache planning
      queryClient.invalidateQueries({ queryKey: appointmentKeys.all(orgId) });
    },
  });

  // Fusion additive de deux leads (org_admin only) — RDV / devis PL / chantier /
  // interventions re-parentés côté DB → invalider tout ce qui les affiche.
  const mergeMutation = useMutation({
    mutationFn: ({ survivorId, absorbedId }) => unwrapResult(leadsService.mergeLeads(survivorId, absorbedId)),
    onSuccess: () => {
      invalidateLeads();
      queryClient.invalidateQueries({ queryKey: kanbanCardKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: appointmentKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: chantierKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: interventionKeys.all(orgId) });
      queryClient.invalidateQueries({ queryKey: ['pennylane', orgId] });
    },
  });

  // Changer le statut — le service porte `clientCreated` (fiche client créée par
  // la transition) HORS de `data` : on le remonte à côté du lead.
  const statusMutation = useMutation({
    mutationFn: async ({ leadId, statusId, userId, extra }) => {
      const r = await leadsService.updateLeadStatus(leadId, statusId, userId, extra);
      if (r?.error) throw r.error;
      return { lead: r?.data ?? null, clientCreated: r?.clientCreated ?? null };
    },
    onSuccess: () => {
      invalidateLeads();
      // « Gagné » sans Pennylane crée le chantier : l'écran Chantiers doit le montrer aussitôt.
      queryClient.invalidateQueries({ queryKey: chantierKeys.all(orgId) });
    },
  });

  // Assigner un lead
  const assignMutation = useMutation({
    mutationFn: ({ leadId, assignedUserId, currentUserId }) =>
      unwrapResult(leadsService.assignLead(leadId, assignedUserId, currentUserId)),
    onSuccess: invalidateLeads,
  });

  // Convertir en client
  const convertMutation = useMutation({
    mutationFn: ({ leadId, orgId, userId }) =>
      unwrapResult(leadsService.convertLeadToClient(leadId, orgId, userId)),
    onSuccess: () => {
      invalidateLeads();
      // Invalider aussi le cache clients
      queryClient.invalidateQueries({ queryKey: clientKeys.all(orgId) });
    },
  });

  // Ajouter une note
  const addNoteMutation = useMutation({
    mutationFn: ({ leadId, orgId, userId, description }) =>
      unwrapResult(leadsService.addLeadNote(leadId, { orgId, userId, description })),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: leadKeys.activities(orgId, variables.leadId) });
    },
  });

  // Enregistrer un appel
  const logCallMutation = useMutation({
    mutationFn: ({ leadId, orgId, userId, description }) =>
      unwrapResult(leadsService.logCall(leadId, { orgId, userId, description })),
    onSuccess: invalidateLeads,
  });

  // Mappage d'arguments (aucun try/catch : le rejet remonte à l'appelant)
  const updateLead = useCallback((leadId, updates) => updateMutation.mutateAsync({ leadId, updates }), [updateMutation]);
  const mergeLeads = useCallback((survivorId, absorbedId) => mergeMutation.mutateAsync({ survivorId, absorbedId }), [mergeMutation]);
  const updateLeadStatus = useCallback((leadId, statusId, userId, extra) => statusMutation.mutateAsync({ leadId, statusId, userId, extra }), [statusMutation]);
  const assignLead = useCallback((leadId, assignedUserId, currentUserId) => assignMutation.mutateAsync({ leadId, assignedUserId, currentUserId }), [assignMutation]);
  const convertLead = useCallback((leadId, orgId, userId) => convertMutation.mutateAsync({ leadId, orgId, userId }), [convertMutation]);
  const addNote = useCallback((leadId, orgId, userId, description) => addNoteMutation.mutateAsync({ leadId, orgId, userId, description }), [addNoteMutation]);
  const logCall = useCallback((leadId, orgId, userId, description) => logCallMutation.mutateAsync({ leadId, orgId, userId, description }), [logCallMutation]);

  return {
    createLead: createMutation.mutateAsync,
    updateLead,
    deleteLead: deleteMutation.mutateAsync,
    hardDeleteLead: hardDeleteMutation.mutateAsync,
    mergeLeads,
    updateLeadStatus,
    assignLead,
    convertLead,
    addNote,
    logCall,

    // États
    isCreating: createMutation.isPending,
    isUpdating: updateMutation.isPending,
    isDeleting: deleteMutation.isPending,
    isHardDeleting: hardDeleteMutation.isPending,
    isMerging: mergeMutation.isPending,
    isChangingStatus: statusMutation.isPending,
    isAssigning: assignMutation.isPending,
    isConverting: convertMutation.isPending,
    isAddingNote: addNoteMutation.isPending,
    isLoggingCall: logCallMutation.isPending,
  };
}

// ============================================================================
// HOOK - useLeadSearch (recherche légère pour EventModal)
// ============================================================================

export function useLeadSearch(orgId, { debounceMs = 300, minChars = 2, statusIds = null } = {}) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Debounce
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), debounceMs);
    return () => clearTimeout(timer);
  }, [query, debounceMs]);

  const { data: results, isLoading: searching, error } = useQuery({
    queryKey: leadKeys.search(orgId, debouncedQuery, statusIds),
    queryFn: async () => {
      const { data, error } = await leadsService.searchLeads(orgId, debouncedQuery, 10, statusIds);
      if (error) throw error;
      return data || [];
    },
    enabled: !!orgId && debouncedQuery.length >= minChars,
    staleTime: 10_000,
  });

  const search = useCallback((newQuery) => setQuery(newQuery), []);
  const clear = useCallback(() => {
    setQuery('');
    setDebouncedQuery('');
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
// HOOK - useRecentPipelineCards (liste parcourable pour RDV Bouclage R2)
// Cartes pipeline récentes, surfacées dès l'ouverture du champ leadOnly (sans
// terme de recherche). `enabled` évite tout fetch tant que le mode R2 est inactif.
// ============================================================================
export function useRecentPipelineCards(orgId, { enabled = true, limit = 30 } = {}) {
  // Même portée que la recherche : les siens pour qui n'en voit que les siens.
  const { voir, moi, enAttente } = useDroits('pipeline');
  const fiches = voir === 'tous' ? null : moi.fiches;
  const { data, isLoading } = useQuery({
    queryKey: [...leadKeys.recentCards(orgId), voir, fiches],
    queryFn: () => unwrapResult(leadsService.getRecentPipelineCards(orgId, limit, fiches)),
    enabled: !!orgId && enabled && !enAttente && voir !== 'aucun',
    staleTime: 30_000,
  });

  return { cards: data || [], loading: isLoading };
}

// ============================================================================
// EXPORTS
// ============================================================================

export default useLeads;
