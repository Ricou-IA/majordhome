/**
 * perimetre.service.js — Arpet
 * ============================================================================
 * « Moi » dans l'entreprise : mes fiches commerciales, ce sur quoi je suis posé au planning.
 * Une seule lecture (RPC mon_perimetre, 20270108_1) : la base et l'écran ont la même définition
 * de « les siens » (src/lib/perimetre.js).
 * ============================================================================
 */
import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';

export const perimetreService = {
  /** @returns {Promise<{ data: { fiches: string[], interventions: string[], chantiers: string[] }|null, error: Error|null }>} */
  async getMoi(orgId) {
    return withErrorHandling(async () => {
      if (!orgId) throw new Error('[perimetre] orgId requis');
      const { data, error } = await supabase.rpc('mon_perimetre', { p_org_id: orgId });
      if (error) throw error;
      return {
        fiches: data?.fiches || [],
        interventions: data?.interventions || [],
        chantiers: data?.chantiers || [],
      };
    }, 'perimetre.getMoi');
  },

  /**
   * Combien de leads sont attribués à un membre, par toutes ses fiches commerciales, actives ou non (« les siens »).
   * Pour l'administrateur, qui voit tous les leads : un autre compterait les siens.
   * @returns {Promise<{ data: number|null, error: Error|null }>}
   */
  async compterLeads(orgId, userId) {
    return withErrorHandling(async () => {
      if (!orgId || !userId) throw new Error('[perimetre] orgId et userId requis');
      const { data: fiches, error } = await supabase
        .from('majordhome_commercials').select('id').eq('org_id', orgId).eq('profile_id', userId);
      if (error) throw error;
      if (!fiches?.length) return 0;
      const { count, error: countError } = await supabase
        .from('majordhome_leads').select('id', { count: 'exact', head: true })
        .eq('org_id', orgId).eq('is_deleted', false).in('assigned_user_id', fiches.map((f) => f.id));
      if (countError) throw countError;
      return count ?? null;
    }, 'perimetre.compterLeads');
  },
};
