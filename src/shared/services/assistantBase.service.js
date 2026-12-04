import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';

/**
 * Assistant IA, bêta « explorer la base » — appels à l'edge function `assistant-base`.
 * L'edge répond 200 `{ data, error }` où `error` est un CODE (src/lib/assistant/codes.js, traduit par
 * messageAssistant). On jette une Error dont `message` et `code` portent ce code ; `data` est conservé sur `err.data`
 * (une requête refusée par la base reste une réponse : question gardée, requête, message — cf. reponseDepuisErreur).
 * Appel lui-même en échec : `non_autorise` pour un refus d'accès (401, 403), sinon `service_injoignable`.
 * `orgId` = organisation CORE (useAuth().organization.id).
 */
/** @param {unknown} statut statut HTTP d'un appel refusé @returns {string} code de l'assistant */
const codeDEchec = (statut) => (statut === 401 || statut === 403 ? 'non_autorise' : 'service_injoignable');

async function appeler(action, orgId, extra) {
  const { data, error } = await supabase.functions.invoke('assistant-base', { body: { action, org_id: orgId, ...extra } });
  if (error) {
    const code = codeDEchec(error?.context?.status);
    throw Object.assign(new Error(code), { code });
  }
  if (data?.error) throw Object.assign(new Error(data.error), { code: data.error, data: data.data ?? null });
  return data?.data ?? null;
}

export const assistantBaseService = {
  /**
   * Pose une question. → { question_id, non_gardee, question, comprehension, requete, erreur?, impossible, raison,
   * colonnes, lignes, total, plus }. `question_id` nul avec `non_gardee` : la réponse est là, pas son rangement.
   */
  demander(orgId, { question, precedents = [] }) {
    return withErrorHandling(() => appeler('demander', orgId, { question, precedents }), 'assistantBase.demander');
  },

  /** Rejoue la requête d'une question gardée (ni modèle ni crédit). Même forme que `demander`. */
  rejouer(orgId, questionId) {
    return withErrorHandling(() => appeler('rejouer', orgId, { question_id: questionId }), 'assistantBase.rejouer');
  },

  /** → { questions: [...20 dernières], carte_du, estimation } */
  historique(orgId) {
    return withErrorHandling(() => appeler('historique', orgId, {}), 'assistantBase.historique');
  },

  /** « Ce n'est pas juste ». → { id } */
  signaler(orgId, { questionId, commentaire = '' }) {
    return withErrorHandling(
      () => appeler('signaler', orgId, { question_id: questionId, commentaire }),
      'assistantBase.signaler',
    );
  },

  /** → { signalements: [...] } */
  signalements(orgId) {
    return withErrorHandling(() => appeler('signalements', orgId, {}), 'assistantBase.signalements');
  },
};

export default assistantBaseService;
