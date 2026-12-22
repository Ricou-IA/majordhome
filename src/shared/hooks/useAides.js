import { useMutation, useQuery } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { aidesService } from '@services/aides.service';
import { unwrapResult } from '@lib/serviceHelpers';
import { communesDuCodePostal } from '@/lib/aides/demande.js';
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

/** Communes d'un code postal complet (geo.api.gouv.fr). */
export function useCommunes(codePostal) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error } = useQuery({
    queryKey: aidesKeys.communes(orgId, codePostal),
    queryFn: () => unwrapResult(communesDuCodePostal(codePostal)),
    enabled: !!orgId && /^\d{5}$/.test(codePostal || ''),
    staleTime: 60 * 60_000,
  });
  return { communes: data ?? [], isLoading, error };
}

/** Calcul de la prime. `gcTime: 0` : la demande porte un revenu, elle ne reste pas en mémoire après la fenêtre. */
export function useCalculAides() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { mutateAsync, isPending } = useMutation({
    mutationFn: (demande) => unwrapResult(aidesService.calculer(orgId, demande)),
    gcTime: 0,
  });
  return { calculer: mutateAsync, isCalculating: isPending };
}

/** Saisie gardée avec un devis. Elle porte un revenu : `gcTime: 0`, elle ne reste pas en mémoire après la fenêtre. */
export function useSaisieAidesGardee(quoteId, actif) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, isSuccess } = useQuery({
    queryKey: aidesKeys.saisie(orgId, quoteId),
    queryFn: () => unwrapResult(aidesService.lireSaisie(orgId, quoteId)),
    enabled: !!orgId && !!quoteId && actif,
    gcTime: 0,
    staleTime: Infinity,
  });
  return { saisie: data ?? null, isLoading, absente: isSuccess && data === null };
}

/** Écritures de la saisie : à l'enregistrement du devis, et sur sa copie. */
export function useSaisieAidesMutations() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const garder = useMutation({
    mutationFn: ({ quoteId, saisie }) => unwrapResult(aidesService.enregistrerSaisie(orgId, quoteId, saisie)),
    gcTime: 0,
  });
  const copier = useMutation({ mutationFn: ({ quoteId, copieId }) => unwrapResult(aidesService.copierSaisie(orgId, quoteId, copieId)), gcTime: 0 });
  return { garderSaisie: garder.mutateAsync, copierSaisie: copier.mutateAsync };
}
