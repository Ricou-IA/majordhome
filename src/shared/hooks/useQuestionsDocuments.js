/**
 * useQuestionsDocuments.js — « Demander à la documentation » : état de la documentation d'un client, question,
 * questions posées, signalement.
 * ============================================================================
 * Les mutations résolvent avec `data` et REJETTENT sur refus (unwrapResult) : l'erreur porte `code`, à traduire par
 * `messageErreurQuestion` (src/lib/documents/questionEcran.js). `etat` reste `undefined` tant que la lecture n'a pas
 * réussi : l'écran n'écrit jamais « aucune documentation » sur une lecture en cours ou en échec.
 * ============================================================================
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { questionsDocumentsService } from '@services/questionsDocuments.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { questionsDocumentsKeys } from '@hooks/cacheKeys';

const lire = (promesse) => async () => {
  const { data, error } = await promesse();
  if (error) throw error;
  return data;
};

/** État pour la barre : estimation en crédits et, avec un client, où en est la documentation de ses appareils. */
export function useEtatQuestion({ clientId, enabled = true } = {}) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: questionsDocumentsKeys.etat(orgId, clientId || null),
    queryFn: lire(() => questionsDocumentsService.etat(orgId, { clientId })),
    enabled: !!orgId && enabled,
    staleTime: 60 * 1000,
  });
  return { etat: data, isLoading, error, refetch };
}

/** Met en préparation les documents en attente des appareils du client, puis relit l'état. */
export function usePreparerDocumentation() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (clientId) => unwrapResult(await questionsDocumentsService.preparer(orgId, clientId)),
    onSuccess: (_data, clientId) => {
      queryClient.invalidateQueries({ queryKey: questionsDocumentsKeys.etat(orgId, clientId || null) });
    },
  });
}

/** Pose une question. `mutateAsync({ question, clientId?, equipmentModelId?, genre? })` → { question_id, reponse, par_mots_seulement }. */
export function useDemanderDocumentation() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (demande) => unwrapResult(await questionsDocumentsService.demander(orgId, demande)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: questionsDocumentsKeys.historiques(orgId) });
    },
  });
}

/** Questions posées : les siennes, celles d'un client, ou toutes (`portee: 'toutes'`, administrateur). */
export function useHistoriqueQuestions({ clientId, portee, enabled = true } = {}) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: questionsDocumentsKeys.historique(orgId, `${portee || 'siennes'}:${clientId || ''}`),
    queryFn: lire(() => questionsDocumentsService.historique(orgId, { clientId, portee })),
    enabled: !!orgId && enabled,
  });
  return { questions: data?.questions, isLoading, error, refetch };
}

/** « Ce n'est pas juste ». `mutateAsync({ questionId, commentaire? })`. */
export function useSignalerQuestion() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (signalement) => unwrapResult(await questionsDocumentsService.signaler(orgId, signalement)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: questionsDocumentsKeys.historiques(orgId) });
    },
  });
}
