/**
 * useEntretienSAV.js - Majord'home Artisan
 * ============================================================================
 * Hooks TanStack React Query pour le module Entretien & SAV (Kanban unifié).
 *
 * Pattern identique à useChantiers.js :
 * - useEntretienSAV(orgId) → liste items
 * - useEntretienSAVMutations() → mutations + invalidation
 * - useEntretienSAVStats(orgId) → stats dashboard
 *
 * @version 1.0.0 - Sprint 8 Entretien & SAV
 * @version 1.1.0 - Contrat unique des mutations : mutateAsync résout avec la
 *   donnée et REJETTE sur refus (unwrapResult). Les toasts d'erreur vivent dans
 *   `onError` (qui ne se déclenchait jamais tant que le service ne throwait pas).
 * ============================================================================
 */

import { useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { savService } from '@services/sav.service';
import { savClotureService } from '@services/savCloture.service';
import { callCampaignsService } from '@services/callCampaigns.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { entretienSavKeys, callAttemptKeys, appointmentKeys } from '@hooks/cacheKeys';
import { useAuth } from '@contexts/AuthContext';
import { logger } from '@lib/logger';
import { useEtatsProjets } from '@hooks/useSavProjet';
import { etatProjet } from '@/lib/savProjet';

// Re-export for backward compatibility
export { entretienSavKeys } from '@hooks/cacheKeys';

// ============================================================================
// HOOK : LISTE ITEMS (KANBAN)
// ============================================================================

/**
 * Charge tous les items entretien + SAV d'une organisation
 * @param {string} orgId
 * @returns {{ items: Array, isLoading: boolean, error: Error, refresh: Function }}
 */
export function useEntretienSAV(orgId) {
  const { data: baseItems, isLoading, error, refetch } = useQuery({
    queryKey: entretienSavKeys.list(orgId),
    queryFn: async () => {
      const { data, error } = await savService.getEntretiensSAV({ orgId });
      if (error) throw error;
      return data;
    },
    enabled: !!orgId,
    staleTime: 15_000,
  });

  const { data: callStats = [] } = useQuery({
    queryKey: callAttemptKeys.stats(orgId),
    queryFn: () => callCampaignsService.getStats(orgId),
    enabled: !!orgId,
    staleTime: 15_000,
    select: (r) => r?.data ?? [],
  });

  const statsByIntervention = useMemo(() => {
    const m = new Map();
    (callStats || []).forEach((s) => { if (s.intervention_id) m.set(s.intervention_id, s); });
    return m;
  }, [callStats]);

  // Demandes SAV reliées à un projet (devis de remplacement) : leur place dans le kanban se lit
  // sur l'état du projet (src/lib/savProjet.js). Lecture inconnue ⇒ `projet.etat = 'inconnu'`.
  const leadIds = useMemo(
    () => (baseItems || []).filter((it) => it.intervention_type === 'sav' && it.lead_id).map((it) => it.lead_id),
    [baseItems],
  );
  const { etats: etatsProjets, isLoading: projetsEnChargement } = useEtatsProjets(orgId, leadIds);

  const itemsWithCalls = useMemo(
    () => (baseItems || []).map((it) => {
      const s = statsByIntervention.get(it.id);
      const projet = etatProjet(it, etatsProjets);
      if (!s && !projet) return it;
      return {
        ...it,
        ...(s ? { call_count: s.call_count, last_call_at: s.last_call_at, last_call_result: s.last_call_result } : null),
        ...(projet ? { projet } : null),
      };
    }),
    [baseItems, statsByIntervention, etatsProjets],
  );

  return {
    items: itemsWithCalls,
    // Les projets reliés se lisent juste après la liste : tant qu'ils chargent, le kanban attend
    // (recette 2026-12-12, B1 : « 76 éléments » puis 72). Lecture en échec : les cartes restent
    // montrées, état « inconnu », jamais masquées.
    isLoading: isLoading || projetsEnChargement,
    error,
    refresh: refetch,
  };
}

// ============================================================================
// HOOK : STATS DASHBOARD
// ============================================================================

/**
 * Charge les statistiques entretien + SAV
 * @param {string} orgId
 * @returns {{ stats: Object, isLoading: boolean, error: Error }}
 */
export function useEntretienSAVStats(orgId) {
  const { data, isLoading, error } = useQuery({
    queryKey: entretienSavKeys.stats(orgId),
    queryFn: async () => {
      const { data, error } = await savService.getStats(orgId);
      if (error) throw error;
      return data;
    },
    enabled: !!orgId,
    staleTime: 30_000,
  });

  return {
    stats: data || null,
    isLoading,
    error,
  };
}

// ============================================================================
// HOOK : MUTATIONS
// ============================================================================

/** Champs d'une intervention que la carte du kanban lit tels quels (jamais un champ calculé par la vue). */
const CHAMPS_DE_CARTE = [
  'workflow_status', 'sav_urgency', 'sav_description', 'report_notes', 'parts_order_status',
  'devis_status', 'devis_amount', 'includes_entretien', 'scheduled_date', 'invoiced_at',
  'planned_team_size', 'planned_days',
];
function champsDeCarte(ligne) {
  return Object.fromEntries(CHAMPS_DE_CARTE.filter((c) => c in ligne).map((c) => [c, ligne[c]]));
}

/**
 * Mutations pour le kanban Entretien & SAV
 * @returns {Object} Mutation functions + loading states
 */
export function useEntretienSAVMutations() {
  const queryClient = useQueryClient();
  const { organization } = useAuth();
  const orgId = organization?.id;

  const invalidateAll = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: entretienSavKeys.all(orgId) });
  }, [queryClient, orgId]);

  // La carte suit l'écriture tout de suite (recette 2026-12-12, D7 / D9 : elle ne bougeait
  // qu'une fois la liste entière relue — plusieurs secondes, ou jamais vu avant de quitter
  // l'écran). La ligne rendue par l'écriture est posée dans la liste, puis la liste est relue.
  const apresEcriture = useCallback((ligne) => {
    if (ligne?.id) {
      queryClient.setQueryData(entretienSavKeys.list(orgId), (cartes) => (Array.isArray(cartes)
        ? cartes.map((c) => (c.id === ligne.id ? { ...c, ...champsDeCarte(ligne) } : c))
        : cartes));
    }
    invalidateAll();
  }, [queryClient, orgId, invalidateAll]);

  // --- Création entretien ---
  const createEntretienMutation = useMutation({
    mutationFn: (params) => unwrapResult(savService.createEntretien(params)),
    onSuccess: () => {
      invalidateAll();
      toast.success('Entretien programmé');
    },
    onError: (err) => {
      logger.error('[useEntretienSAV] createEntretien error:', err);
      toast.error('Erreur lors de la création');
    },
  });

  // --- Création SAV ---
  const createSAVMutation = useMutation({
    mutationFn: (params) => unwrapResult(savService.createSAV(params)),
    onSuccess: () => {
      invalidateAll();
      toast.success('Demande SAV créée');
    },
    onError: (err) => {
      logger.error('[useEntretienSAV] createSAV error:', err);
      toast.error('Erreur lors de la création SAV');
    },
  });

  // --- Transition workflow ---
  const statusMutation = useMutation({
    mutationFn: ({ interventionId, newStatus }) =>
      unwrapResult(savService.updateWorkflowStatus(interventionId, newStatus)),
    onSuccess: apresEcriture,
    onError: (err) => {
      logger.error('[useEntretienSAV] updateWorkflowStatus error:', err);
      toast.error('Erreur de transition');
    },
  });

  // --- Déplanification (Planifié → À planifier : les RDV liés partent avec la carte) ---
  // Le service renvoie { deleted, error } sans throw : on lève ici pour que
  // onError ET le catch de l'appelant voient l'échec (contrairement à statusMutation).
  // Invalidation même en erreur : une partie des RDV peut déjà être supprimée,
  // le kanban et le planning doivent montrer l'état réel, pas celui d'avant.
  const unscheduleMutation = useMutation({
    mutationFn: async ({ card }) => {
      const result = await savService.unscheduleEntretien({ card, coreOrgId: orgId });
      if (result.error) throw result.error;
      return result;
    },
    onSettled: () => {
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: appointmentKeys.all(orgId) });
    },
    onError: (err) => {
      logger.error('[useEntretienSAV] unscheduleEntretien error:', err);
      toast.error('Erreur lors de la déplanification');
    },
  });

  // --- « Intervention faite » : SAV clôturé sans planification, RDV inscrit après coup ---
  // Invalidation même en erreur : la carte ou le planning peuvent avoir bougé à moitié,
  // l'écran doit montrer l'état réel. Le message d'erreur du service dit ce qui EST fait.
  const closeWithoutSchedulingMutation = useMutation({
    mutationFn: ({ card, saisie }) =>
      unwrapResult(savClotureService.cloturerSansPlanifier({ card, coreOrgId: orgId, saisie })),
    onSettled: () => {
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: appointmentKeys.all(orgId) });
    },
    onError: (err) => {
      logger.error('[useEntretienSAV] cloturerSansPlanifier error:', err);
    },
  });

  // --- Commande pièces ---
  const partsOrderMutation = useMutation({
    mutationFn: ({ interventionId, status }) =>
      unwrapResult(savService.updatePartsOrderStatus(interventionId, status)),
    onSuccess: apresEcriture,
    onError: (err) => {
      logger.error('[useEntretienSAV] updatePartsOrder error:', err);
      toast.error('Erreur mise à jour commande');
    },
  });

  // --- Devis ---
  const devisMutation = useMutation({
    mutationFn: ({ interventionId, amount, status }) =>
      unwrapResult(savService.updateDevis(interventionId, { amount, status })),
    onSuccess: apresEcriture,
    onError: (err) => {
      logger.error('[useEntretienSAV] updateDevis error:', err);
      toast.error('Erreur mise à jour devis');
    },
  });

  // --- Notes ---
  const notesMutation = useMutation({
    mutationFn: ({ interventionId, notes }) =>
      unwrapResult(savService.updateNotes(interventionId, notes)),
    onSuccess: apresEcriture,
    onError: (err) => {
      logger.error('[useEntretienSAV] updateNotes error:', err);
      toast.error('Erreur sauvegarde notes');
    },
  });

  // --- Description SAV ---
  const descriptionMutation = useMutation({
    mutationFn: ({ interventionId, description }) =>
      unwrapResult(savService.updateSavDescription(interventionId, description)),
    onSuccess: apresEcriture,
    onError: (err) => {
      logger.error('[useEntretienSAV] updateDescription error:', err);
      toast.error('Erreur sauvegarde description');
    },
  });

  // --- Sauvegarde groupée (bouton Enregistrer) ---
  const updateFieldsMutation = useMutation({
    mutationFn: ({ interventionId, fields }) =>
      unwrapResult(savService.updateFields(interventionId, fields)),
    onSuccess: apresEcriture,
    onError: (err) => {
      logger.error('[useEntretienSAV] updateFields error:', err);
      toast.error('Erreur sauvegarde');
    },
  });

  return {
    // Création
    createEntretien: (params) => createEntretienMutation.mutateAsync(params),
    createSAV: (params) => createSAVMutation.mutateAsync(params),

    // Transitions
    updateWorkflowStatus: (interventionId, newStatus) =>
      statusMutation.mutateAsync({ interventionId, newStatus }),
    /** @returns {Promise<{ deleted: number }>} nombre de RDV supprimés du planning */
    unscheduleEntretien: (card) => unscheduleMutation.mutateAsync({ card }),
    /** SAV traité sans planification : carte en Réalisé + RDV terminé inscrit au planning. Rejette avec un message lisible. */
    closeWithoutScheduling: (card, saisie) => closeWithoutSchedulingMutation.mutateAsync({ card, saisie }),
    isClosingWithoutScheduling: closeWithoutSchedulingMutation.isPending,

    // SAV fields
    updatePartsOrder: (interventionId, status) =>
      partsOrderMutation.mutateAsync({ interventionId, status }),
    updateDevis: (interventionId, amount, status) =>
      devisMutation.mutateAsync({ interventionId, amount, status }),

    // Common
    updateNotes: (interventionId, notes) =>
      notesMutation.mutateAsync({ interventionId, notes }),
    updateDescription: (interventionId, description) =>
      descriptionMutation.mutateAsync({ interventionId, description }),

    // Grouped save
    updateFields: (interventionId, fields) =>
      updateFieldsMutation.mutateAsync({ interventionId, fields }),

    // Loading states
    isCreatingEntretien: createEntretienMutation.isPending,
    isCreatingSAV: createSAVMutation.isPending,
    isUpdatingStatus: statusMutation.isPending,
    isUnscheduling: unscheduleMutation.isPending,
    isUpdatingPartsOrder: partsOrderMutation.isPending,
    isUpdatingDevis: devisMutation.isPending,
    isSavingNotes: notesMutation.isPending,
    isSavingFields: updateFieldsMutation.isPending,

    // Invalidation manuelle
    invalidateAll,
  };
}
