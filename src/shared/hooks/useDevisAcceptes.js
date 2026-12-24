/**
 * useDevisAcceptes.js — Arpet
 * ============================================================================
 * Enregistre quels devis du lead le client a acceptés (entreprise sans Pennylane) et
 * reporte leur total sur le lead. Rejette sur refus : l'appelant fait try/catch + toast.
 * ============================================================================
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { devisAcceptesService } from '@services/devisAcceptes.service';
import { leadsService } from '@services/leads.service';
import { chantierKeys, devisKeys, kanbanCardKeys, leadKeys } from '@hooks/cacheKeys';
import { changementsAcceptation } from '@/lib/devisAuGain';
import { unwrapResult } from '@/lib/serviceHelpers';

export function useDevisAcceptesMutation() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();

  const mutation = useMutation({
    /** @param {{ leadId: string, quotes: object[], ids: string[] }} p @returns {Promise<string[]>} numéros des devis acceptés */
    mutationFn: async ({ leadId, quotes, ids }) => {
      const { accepter, retirer, montantHt, numeros } = changementsAcceptation(quotes, ids);
      await unwrapResult(devisAcceptesService.enregistrer({ orgId, leadId, accepter, retirer }));
      // la carte du pipeline et le tableau de bord lisent le montant sur le lead
      await unwrapResult(leadsService.updateLead(leadId, { order_amount_ht: montantHt }));
      return numeros;
    },
    // une écriture sur deux peut être passée : on relit dans tous les cas
    onSettled: () => {
      [devisKeys, leadKeys, kanbanCardKeys, chantierKeys].forEach((cles) => {
        queryClient.invalidateQueries({ queryKey: cles.all(orgId) });
      });
    },
  });

  return { enregistrerDevisAcceptes: mutation.mutateAsync, enregistrement: mutation.isPending };
}
