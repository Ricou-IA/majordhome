import { supabase } from '@lib/supabaseClient';
import { withErrorHandling } from '@lib/serviceHelpers';

/** Conditions générales de vente d'Arpet : lisibles sans compte (edge `conditions`). */
export const conditionsService = {
  /** @returns {Promise<{ data: { version: string, url: string }|null, error: Error|null }>} data null : rien de publié. */
  getEnVigueur: () => withErrorHandling(async () => {
    const { data, error } = await supabase.functions.invoke('conditions', { body: {} });
    if (error) throw error;
    return data?.data ?? null;
  }, 'conditions.getEnVigueur'),
};
