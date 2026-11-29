import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';
import { fetchAllPages } from '@/lib/postgrestUtils';

/**
 * « Demander à la notice » — appels à l'edge function `ia-notice` et lecture de la consommation de crédits.
 * L'edge répond 200 `{ data, error }` où `error` est un CODE (src/lib/ia/codes.js, traduit par messageIa). On jette
 * une Error dont `message` et `code` portent ce code ; `data` (solde, texte brut d'une réponse illisible…) est
 * conservé sur `err.data`. Appel lui-même en échec : `service_injoignable` (message générique).
 * `orgId` = organisation CORE (useAuth().organization.id).
 */
async function appeler(action, orgId, extra) {
  const { data, error } = await supabase.functions.invoke('ia-notice', { body: { action, org_id: orgId, ...extra } });
  if (error) throw Object.assign(new Error('service_injoignable'), { code: 'service_injoignable' });
  if (data?.error) throw Object.assign(new Error(data.error), { code: data.error, data: data.data ?? null });
  return data?.data ?? null;
}

const COLONNES_USAGE = 'id, usage, statut, credits_reserves, credits_reels, cout_usd, modele, equipment_id, created_at, user_id, user_name, code_erreur';

export const iaNoticeService = {
  /** → { palier, solde, estimation, reserve, documents: [{ id, titre, type, statut }], peutDemander, raison } */
  etat(orgId, equipmentId) {
    return withErrorHandling(() => appeler('etat', orgId, { equipment_id: equipmentId }), 'iaNotice.etat');
  },

  /** Prépare UN document (≤ 4 pages par appel). → { statut, pages_faites, nb_pages } */
  preparer(orgId, equipmentId, documentId) {
    return withErrorHandling(
      () => appeler('preparer', orgId, { equipment_id: equipmentId, document_id: documentId }),
      'iaNotice.preparer',
    );
  },

  /** Pose la question. → { question_id, reponse } */
  demander(orgId, { equipmentId, interventionId = null, demande }) {
    return withErrorHandling(
      () => appeler('demander', orgId, { equipment_id: equipmentId, intervention_id: interventionId, demande }),
      'iaNotice.demander',
    );
  },

  /** Les 20 dernières questions de cet appareil, la plus récente d'abord. */
  historique(orgId, equipmentId) {
    return withErrorHandling(() => appeler('historique', orgId, { equipment_id: equipmentId }), 'iaNotice.historique');
  },

  /** Solde du mois (org_admin) : `public.ia_solde`, seule définition, lue par l'edge. → { palier, dotation, solde } */
  solde(orgId) {
    return withErrorHandling(() => appeler('solde', orgId, {}), 'iaNotice.solde');
  },

  /** Journal des usages IA entre deux instants ISO (fin exclue), en entier (org_admin : RLS). */
  consommation(orgId, { debut, fin }) {
    return withErrorHandling(
      () => fetchAllPages((from, to) => supabase
        .from('majordhome_ia_usages')
        .select(COLONNES_USAGE)
        .eq('org_id', orgId)
        .gte('created_at', debut)
        .lt('created_at', fin)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
      'iaNotice.consommation',
    );
  },
};
