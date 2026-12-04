/**
 * imprevus.service.js — journal des imprévus d'un RDV (annulation, décalage, avec motif).
 * ============================================================================
 * Vue `majordhome_appointment_imprevus` (security_invoker, RLS membres de l'org ;
 * migration 20261204_1). Ajout seul : on n'y modifie ni n'y supprime rien. L'auteur
 * est posé par la base. Ligne construite par `ligneImprevu` (src/lib/imprevus.js).
 *
 * `org_id` = org MAJORDHOME (celle de `appointments.org_id`), pas l'org core.
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@lib/serviceHelpers';

const COLONNES = 'id, org_id, appointment_id, kind, motif, commentaire, ancien_date, ancien_debut, ancien_fin, nouveau_date, nouveau_debut, nouveau_fin, client_etait_confirme, created_by, created_at';

export const imprevusService = {
  /**
   * Note un imprévu. Un échec n'annule jamais le geste métier : l'appelant le dit.
   * @param {object} ligne  cf. ligneImprevu
   */
  async noter(ligne) {
    return withErrorHandling(async () => {
      const { error } = await supabase.from('majordhome_appointment_imprevus').insert(ligne);
      if (error) throw error;
      return true;
    }, 'imprevus.noter');
  },

  /** Imprévus d'un RDV, du plus récent au plus ancien. */
  async listerPourRdv({ orgId, appointmentId }) {
    if (!orgId || !appointmentId) return { data: [], error: null };
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_appointment_imprevus')
        .select(COLONNES)
        .eq('org_id', orgId)
        .eq('appointment_id', appointmentId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data || [];
    }, 'imprevus.listerPourRdv');
  },

  /**
   * Décalages dont l'ANCIEN créneau tombe dans la plage affichée (« Anciens créneaux »).
   * @param {{ orgId: string, startDate: string, endDate: string }} p  orgId = org majordhome
   */
  async listerDecalages({ orgId, startDate, endDate }) {
    if (!orgId || !startDate || !endDate) return { data: [], error: null };
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_appointment_imprevus')
        .select(COLONNES)
        .eq('org_id', orgId)
        .eq('kind', 'decalage')
        .gte('ancien_date', startDate)
        .lte('ancien_date', endDate)
        .order('created_at', { ascending: true })
        .limit(1000);
      if (error) throw error;
      return data || [];
    }, 'imprevus.listerDecalages');
  },
};

export default imprevusService;
