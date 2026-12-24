/**
 * devisAcceptes.service.js — Arpet
 * ============================================================================
 * Devis faits dans Arpet et acceptés par le client, pour une entreprise sans Pennylane.
 * Le choix se calcule dans `src/lib/devisAuGain.js` ; ici, les seules écritures.
 * ============================================================================
 */
import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';

export const devisAcceptesService = {
  /**
   * @param {{ orgId: string, leadId: string, accepter: string[], retirer: Array<{ id: string, status: string }> }} p
   */
  async enregistrer({ orgId, leadId, accepter, retirer }) {
    return withErrorHandling(async () => {
      if (!orgId || !leadId) throw new Error('[devisAcceptes] orgId et leadId requis');
      const ecrire = async (id, valeurs) => {
        const { data, error } = await supabase
          .from('majordhome_quotes_write')
          .update(valeurs)
          .eq('id', id)
          .eq('org_id', orgId)
          .eq('lead_id', leadId)
          .select('id');
        if (error) throw error;
        // droit manquant : la base ne modifie rien et ne signale rien
        if (!data?.length) throw new Error('Le devis n’a pas pu être modifié');
      };
      for (const id of accepter) await ecrire(id, { status: 'accepte', accepted_at: new Date().toISOString() });
      for (const { id, status } of retirer) await ecrire(id, { status, accepted_at: null });
      return true;
    }, 'devisAcceptes.enregistrer');
  },
};
