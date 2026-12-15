/**
 * metiers.service.js — Majord'home Artisan
 * ============================================================================
 * Usages d'un type de projet (Paramètres → Mon activité) : un type porté par des
 * leads ne se supprime pas, il se décoche (la fiche du lead n'aurait plus que sa clé).
 * ============================================================================
 */
import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';

export const metiersService = {
  /**
   * Nombre de leads qui portent ce type de projet.
   * @param {string} orgId  org CORE
   * @param {string} familleKey  clé du type (`leads.project_family_key`)
   * @returns {Promise<{ data: number|null, error: Error|null }>}
   */
  async compterLeads(orgId, familleKey) {
    return withErrorHandling(async () => {
      if (!orgId) throw new Error('[metiersService] orgId est requis');
      const { count, error } = await supabase
        .from('majordhome_leads')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .eq('project_family_key', familleKey)
        .eq('is_deleted', false);
      if (error) throw error;
      return count ?? 0;
    }, 'metiers.compterLeads');
  },
};
