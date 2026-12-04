/**
 * clientMerge.service.js - Majord'home Artisan
 * ============================================================================
 * Fusion de deux fiches client. Tout se décide en base (migration 20261204_3) :
 * `client_merge_preview` montre exactement ce que `client_merge` fera (mêmes fonctions
 * internes), et l'organisation est dérivée des deux fiches. Le navigateur n'écrit rien
 * d'autre que l'appel de la fonction.
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';

export const clientMergeService = {
  /**
   * Aperçu de la fusion : fiches, comptes des deux côtés, sort de chaque champ, refus.
   * @param {string} survivorId fiche qui reste
   * @param {string} absorbedId fiche absorbée
   */
  async preview(survivorId, absorbedId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase.rpc('client_merge_preview', {
        p_survivor_id: survivorId,
        p_absorbed_id: absorbedId,
      });
      if (error) throw error;
      return data;
    }, 'clientMerge.preview');
  },

  /**
   * Fusion : la base rejuge ses refus, déplace, archive et marque la fiche absorbée.
   * @param {string} survivorId
   * @param {string} absorbedId
   */
  async merge(survivorId, absorbedId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase.rpc('client_merge', {
        p_survivor_id: survivorId,
        p_absorbed_id: absorbedId,
      });
      if (error) throw error;
      return data;
    }, 'clientMerge.merge');
  },

  /**
   * Fiches absorbées par une fiche (pour la Timeline et le rappel sur la fiche qui reste).
   * @param {string} orgId
   * @param {string} clientId
   */
  async absorbees(orgId, clientId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_clients')
        .select('id, client_number, display_name, merged_at')
        .eq('org_id', orgId)
        .eq('merged_into', clientId)
        .order('merged_at', { ascending: false });
      if (error) throw error;
      return data || [];
    }, 'clientMerge.absorbees');
  },
};
