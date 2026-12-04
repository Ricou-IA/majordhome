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
   * Une fiche a-t-elle été fusionnée, et dans quelle fiche ? La page de la fiche lit
   * `majordhome_clients_all`, qui ne porte pas le marqueur : on le lit ici.
   * Rend `null` si la fiche n'a pas été fusionnée ; `survivant` vaut `null` s'il est illisible.
   * @param {string} orgId
   * @param {string} clientId
   */
  async etatFusion(orgId, clientId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_clients')
        .select('merged_into, merged_at')
        .eq('org_id', orgId)
        .eq('id', clientId)
        .maybeSingle();
      if (error) throw error;
      if (!data?.merged_into) return null;
      const { data: survivant } = await supabase
        .from('majordhome_clients')
        .select('id, display_name, client_number')
        .eq('org_id', orgId)
        .eq('id', data.merged_into)
        .maybeSingle();
      return { mergedInto: data.merged_into, mergedAt: data.merged_at, survivant: survivant ?? null };
    }, 'clientMerge.etatFusion');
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
