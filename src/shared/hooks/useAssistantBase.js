/**
 * useAssistantBase.js — assistant IA, bêta « explorer la base » : question, rejeu, historique, signalements.
 * ============================================================================
 * Les mutations résolvent avec `data` et REJETTENT sur refus (unwrapResult) : l'erreur porte `code`
 * (src/lib/assistant/codes.js, à traduire par messageAssistant) et, quand la base a refusé la requête, `data`
 * (la question gardée et sa requête : cf. reponseDepuisErreur).
 * ============================================================================
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { assistantBaseService } from '@services/assistantBase.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { assistantKeys, iaKeys } from '@hooks/cacheKeys';

const lire = (promesse) => async () => {
  const { data, error } = await promesse();
  if (error) throw error;
  return data;
};

/**
 * @param {{ ouvert?: boolean }} [options] `ouvert` : la page est accessible (administrateur, modules ouverts)
 * @returns {{ historique: object, signalements: object, demander: Function, isAsking: boolean, rejouer: Function,
 *   isReplaying: boolean, signaler: Function, isReporting: boolean }}
 */
export function useAssistantBase({ ouvert = true } = {}) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();

  const historique = useQuery({
    queryKey: assistantKeys.historique(orgId),
    queryFn: lire(() => assistantBaseService.historique(orgId)),
    enabled: !!orgId && ouvert,
  });
  const signalements = useQuery({
    queryKey: assistantKeys.signalements(orgId),
    queryFn: lire(() => assistantBaseService.signalements(orgId)),
    enabled: !!orgId && ouvert,
  });

  // Une question, aboutie ou non, a pu être gardée et a pu consommer des crédits : on relit dans les deux cas.
  const apresQuestion = () => {
    queryClient.invalidateQueries({ queryKey: assistantKeys.all(orgId) });
    queryClient.invalidateQueries({ queryKey: iaKeys.solde(orgId) });
  };
  const demander = useMutation({
    mutationFn: ({ question, precedents }) => unwrapResult(assistantBaseService.demander(orgId, { question, precedents })),
    onSettled: apresQuestion,
  });
  const rejouer = useMutation({
    mutationFn: (questionId) => unwrapResult(assistantBaseService.rejouer(orgId, questionId)),
  });
  const signaler = useMutation({
    mutationFn: ({ questionId, commentaire }) => unwrapResult(assistantBaseService.signaler(orgId, { questionId, commentaire })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: assistantKeys.all(orgId) }),
  });

  return {
    historique: { data: historique.data || null, isLoading: historique.isLoading, error: historique.error },
    signalements: { data: signalements.data || null, isLoading: signalements.isLoading, error: signalements.error },
    demander: demander.mutateAsync,
    isAsking: demander.isPending,
    rejouer: rejouer.mutateAsync,
    isReplaying: rejouer.isPending,
    signaler: signaler.mutateAsync,
    isReporting: signaler.isPending,
  };
}
