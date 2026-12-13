/**
 * useMensualisation.js — lecture de la mensualisation d'un contrat et lien d'adhésion.
 * `orgId` = org CORE (celle de `useAuth().organization`).
 */
import { useQuery, useMutation } from '@tanstack/react-query';
import { mensualisationService } from '@services/mensualisation.service';
import { unwrapResult } from '@/lib/serviceHelpers';
import { mensualisationKeys } from './cacheKeys';

/**
 * Mensualisation de l'année d'un contrat avec ses échéances (`null` s'il n'y en a pas).
 * @param {{ orgId: string, contractId: string, annee: number, enabled?: boolean }} p
 */
export function useMensualisationContrat({ orgId, contractId, annee, enabled = true }) {
  const { data, isLoading, error } = useQuery({
    queryKey: mensualisationKeys.contrat(orgId, contractId, annee),
    queryFn: () => unwrapResult(mensualisationService.lirePourContrat(orgId, contractId, annee)),
    enabled: enabled && !!orgId && !!contractId && !!annee,
    staleTime: 15_000,
  });
  return { mensualisation: data?.mensualisation ?? null, echeances: data?.echeances ?? [], isLoading, error };
}

/**
 * Nombre d'adhésions d'essai encore en cours de l'organisation (null tant qu'il n'est pas lu, ou s'il est illisible :
 * les réglages refusent alors le passage en réel).
 */
export function useAdhesionsEssai(orgId) {
  const { data, isLoading, error } = useQuery({
    queryKey: mensualisationKeys.adhesionsEssai(orgId),
    queryFn: () => unwrapResult(mensualisationService.compterAdhesionsEssai(orgId)),
    enabled: !!orgId,
    staleTime: 30_000,
  });
  return { nombre: error ? null : (data ?? null), isLoading, error };
}

/** Demande à l'edge le lien d'adhésion signé. `mutateAsync(contractId)` rejette sur un refus (`err.code`). */
export function useSignerLienMensualisation(orgId) {
  return useMutation({
    mutationFn: (contractId) => unwrapResult(mensualisationService.signerLien(orgId, contractId)),
  });
}
