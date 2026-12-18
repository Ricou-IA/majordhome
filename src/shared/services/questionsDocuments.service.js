/**
 * questionsDocuments.service.js — « Demander à la documentation » (edge `documents-repondre`)
 * ============================================================================
 * Chaque méthode rend `{ data, error }`. Un refus de l'edge (HTTP 200 `{ data, error: code }`) devient une Error
 * dont `code` est le code de l'edge (phrases : `messageErreurQuestion` de src/lib/documents/questionEcran.js) et
 * `data` ce que l'edge a joint (le solde, pour `credits_epuises`). Appel lui-même en échec : `service_injoignable`.
 * `orgId` = organisation CORE (useAuth().organization.id). Aucune lecture directe de la base ici : l'edge lit au
 * jeton de la personne.
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling } from '@/lib/serviceHelpers';

async function appeler(action, orgId, extra = {}) {
  if (!orgId) throw new Error('[questionsDocumentsService] orgId est requis');
  const { data, error } = await supabase.functions.invoke('documents-repondre', { body: { action, org_id: orgId, ...extra } });
  if (error) throw Object.assign(new Error('service_injoignable'), { code: 'service_injoignable' });
  if (data?.error) throw Object.assign(new Error(data.error), { code: data.error, data: data.data ?? null });
  return data?.data ?? null;
}

export const questionsDocumentsService = {
  /** → { estimation, appareils?: [{ id, libelle, documents, prets }] } (`appareils` absent sans client). */
  etat(orgId, { clientId } = {}) {
    return withErrorHandling(() => appeler('etat', orgId, clientId ? { client_id: clientId } : {}), 'questionsDocuments.etat');
  },

  /** Met en préparation les documents des appareils du client qui attendent. → { demandes } */
  preparer(orgId, clientId) {
    return withErrorHandling(() => appeler('preparer', orgId, { client_id: clientId }), 'questionsDocuments.preparer');
  },

  /** → { question_id, reponse, par_mots_seulement }. Une question porte sur un client OU sur un modèle, jamais les deux ; `genre` (« regles », « notices ») seulement sans l'un ni l'autre. */
  demander(orgId, { question, clientId, equipmentModelId, genre } = {}) {
    const extra = { question };
    if (clientId) extra.client_id = clientId;
    else if (equipmentModelId) extra.equipment_model_id = equipmentModelId;
    else if (genre) extra.genre = genre;
    return withErrorHandling(() => appeler('demander', orgId, extra), 'questionsDocuments.demander');
  },

  /** → { questions } : 30 au plus, récentes d'abord. `portee: 'toutes'` est réservée à l'administrateur. */
  historique(orgId, { clientId, portee } = {}) {
    const extra = {};
    if (clientId) extra.client_id = clientId;
    if (portee) extra.portee = portee;
    return withErrorHandling(() => appeler('historique', orgId, extra), 'questionsDocuments.historique');
  },

  /** « Ce n'est pas juste ». → { ok: true } */
  signaler(orgId, { questionId, commentaire } = {}) {
    return withErrorHandling(
      () => appeler('signaler', orgId, { question_id: questionId, commentaire: commentaire || null }),
      'questionsDocuments.signaler',
    );
  },
};
