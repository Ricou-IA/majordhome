import { supabase } from '@lib/supabaseClient';
import { withErrorHandling } from '@lib/serviceHelpers';
import { messageAbonnement } from '@/lib/abonnement';

/** Appelle l'edge `abonnement`. Le code de refus devient `err.code`, `err.message` est le texte à afficher. */
async function invoquer(action, orgId, conditions) {
  const { data, error } = await supabase.functions.invoke('abonnement', { body: { action, org_id: orgId, ...(conditions ? { conditions } : {}) } });
  if (!error) return data?.data ?? null;
  let code = null;
  try {
    code = (await error.context?.json?.())?.error || null;
  } catch {
    // Corps non JSON : message par défaut.
  }
  const err = new Error(messageAbonnement(code));
  err.code = code;
  throw err;
}

/** Abonnement de l'entreprise à Arpet : état (base), prix et pages Stripe (edge). Le navigateur n'écrit rien. */
export const abonnementService = {
  /** Accès, dates et état calculés par la base (public.abonnement_etat). */
  getEtat: (orgId) => withErrorHandling(async () => {
    const { data, error } = await supabase.rpc('abonnement_etat', { p_org_id: orgId });
    if (error) throw error;
    return data;
  }, 'abonnement.getEtat'),

  /** @returns {Promise<{ data: { ht_centimes: number, tva_pourcent: number, ttc_centimes: number }|null, error: Error|null }>} */
  getPrix: (orgId) => withErrorHandling(() => invoquer('prix', orgId), 'abonnement.getPrix'),

  /**
   * Adresse de la page Stripe à ouvrir.
   * @param {'souscrire'|'gerer'} action
   * @param {string} [conditions] version des conditions de vente acceptée (exigée pour souscrire)
   */
  ouvrirPage: (orgId, action, conditions) => withErrorHandling(() => invoquer(action, orgId, conditions), 'abonnement.ouvrirPage'),
};
