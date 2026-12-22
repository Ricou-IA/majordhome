import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';

/**
 * Aides CEE du devis — appels à l'edge function `aides-calcul`.
 * L'edge répond 200 `{ data, error, detail }` : `error` est un CODE et `detail` le motif du moteur, traduits à l'écran
 * par messageAides (@/lib/aides/demande.js).
 */
async function appeler(orgId, action, extra) {
  const { data, error } = await supabase.functions.invoke('aides-calcul', { body: { org_id: orgId, action, ...extra } });
  if (error) throw new Error('moteur_indisponible');
  if (data?.error) throw Object.assign(new Error(data.error), { detail: data.detail ?? null });
  return data?.data ?? null;
}

export const aidesService = {
  /** Les travaux d'un devis et leurs questions. → [{ cle, libelle, questions: [{ cle, libelle, possibilites }] }] */
  async gestes(orgId) {
    return withErrorHandling(() => appeler(orgId, 'gestes'), 'aides.gestes');
  },
  /** La prime CEE d'une demande (corpsDeDemande). → { cee, maprimerenov, classe } */
  async calculer(orgId, demande) {
    return withErrorHandling(() => appeler(orgId, 'calculer', { demande }), 'aides.calculer');
  },
};
