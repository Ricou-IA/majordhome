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
};
