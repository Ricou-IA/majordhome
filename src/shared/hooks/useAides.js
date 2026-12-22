import { useMutation, useQuery } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { aidesService } from '@services/aides.service';
import { unwrapResult } from '@lib/serviceHelpers';
import { aidesKeys } from './cacheKeys';

/** Travaux et questions de performance, tels que le moteur les pose. */
export function useGestesAides(actif = true) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: aidesKeys.gestes(orgId),
    queryFn: () => unwrapResult(aidesService.gestes(orgId)),
    enabled: !!orgId && actif,
    staleTime: 60 * 60_000,
  });
  return { gestes: data ?? [], isLoading, error, refetch };
}

/** Calcul de la prime. `gcTime: 0` : la demande porte un revenu, elle ne reste pas en mémoire après la fenêtre. */
export function useCalculAides() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { mutateAsync, isPending, reset } = useMutation({
    mutationFn: (demande) => unwrapResult(aidesService.calculer(orgId, demande)),
    gcTime: 0,
  });
  return { calculer: mutateAsync, isCalculating: isPending, oublier: reset };
}
