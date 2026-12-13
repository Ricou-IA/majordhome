/**
 * gocardlessSecrets.service.js — Majord'home Artisan
 * ============================================================================
 * Secrets GoCardless de l'organisation, rangés dans le Vault (org_secret_*).
 * Écriture seule : le service n'expose AUCUNE lecture de la valeur, seulement
 * l'état (présente / absente). org_secret_set exige un administrateur (vérifié en base).
 * ============================================================================
 */
import { supabase } from '@/lib/supabaseClient';
import { logger } from '@lib/logger';

/** Clés du Vault, verbatim (lues côté serveur par les edges gocardless). */
export const CLES_GOCARDLESS = Object.freeze({
  accessToken: 'gocardless:access_token',
  webhookSecret: 'gocardless:webhook_secret',
});

export const gocardlessSecretsService = {
  /** Range (ou remplace) un secret. La valeur n'est ni journalisée ni renvoyée. */
  async definir(orgId, cle, valeur) {
    try {
      if (!orgId || !cle) throw new Error('[gocardlessSecrets] orgId et cle requis');
      if (typeof valeur !== 'string' || !valeur.trim()) throw new Error('Valeur requise');
      const { error } = await supabase.rpc('org_secret_set', { p_org_id: orgId, p_key: cle, p_value: valeur.trim() });
      if (error) throw error;
      return { data: true, error: null };
    } catch (error) {
      logger.error('[gocardlessSecrets] definir:', { cle, message: error?.message });
      return { data: null, error };
    }
  },

  /** Existence et date du secret (jamais la valeur). */
  async etat(orgId, cle) {
    try {
      if (!orgId || !cle) throw new Error('[gocardlessSecrets] orgId et cle requis');
      const { data, error } = await supabase.rpc('org_secret_status', { p_org_id: orgId, p_key: cle });
      if (error) throw error;
      return { data: { exists: data?.exists === true, updatedAt: data?.updated_at || null }, error: null };
    } catch (error) {
      logger.error('[gocardlessSecrets] etat:', { cle, message: error?.message });
      return { data: null, error };
    }
  },
};
