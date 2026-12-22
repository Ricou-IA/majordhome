import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@contexts/AuthContext';
import { abonnementKeys } from '@hooks/cacheKeys';
import { unwrapResult } from '@lib/serviceHelpers';
import { abonnementService } from '@services/abonnement.service';

const ATTENTE_MS = 30_000;

/**
 * État de l'abonnement de l'entreprise. Relu toutes les demi-heures : une session laissée ouverte voit la fermeture.
 * `etat` absent (chargement, panne) ⇒ l'écran reste ouvert.
 * @param {{ actif?: boolean }} [options]
 */
export function useAbonnement({ actif = true } = {}) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data: etat = null, isLoading } = useQuery({
    queryKey: abonnementKeys.etat(orgId),
    queryFn: () => unwrapResult(abonnementService.getEtat(orgId)),
    enabled: !!orgId && actif,
    staleTime: 5 * 60_000,
    refetchInterval: 30 * 60_000,
    retry: 1,
  });
  return { etat, isLoading };
}

export function usePrixAbonnement({ actif = true } = {}) {
  const { organization, isOrgAdmin } = useAuth();
  const orgId = organization?.id;
  return useQuery({
    queryKey: abonnementKeys.prix(orgId),
    queryFn: () => unwrapResult(abonnementService.getPrix(orgId)),
    enabled: !!orgId && isOrgAdmin && actif,
    staleTime: 10 * 60_000,
    retry: false,
  });
}

/** Ouvre la page de paiement ou l'espace de gestion Stripe à la place d'Arpet. */
export function useOuvrirStripe() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  const { mutate, isPending, isSuccess } = useMutation({
    mutationFn: (action) => unwrapResult(abonnementService.ouvrirPage(orgId, action)),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error) => {
      toast.error(error.message);
      queryClient.invalidateQueries({ queryKey: abonnementKeys.etat(orgId) });
    },
  });
  // Bouton bloqué jusqu'au départ de la page : pas de double souscription par double clic.
  return { ouvrir: mutate, enCours: isPending || isSuccess };
}

/**
 * Retour de Stripe (`?retour=succes`) : seul le webhook ouvre l'accès, il peut arriver quelques secondes après.
 * L'état est relu toutes les trois secondes, trente secondes au plus.
 * @returns {'attente'|'tarde'|null}
 */
export function useRetourPaiement(etat) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [tarde, setTarde] = useState(false);
  const attend = params.get('retour') === 'succes' && etat?.etat !== 'abonne';

  useEffect(() => {
    if (!attend || tarde || !orgId) return undefined;
    const relire = setInterval(() => queryClient.invalidateQueries({ queryKey: abonnementKeys.etat(orgId) }), 3000);
    const fin = setTimeout(() => setTarde(true), ATTENTE_MS);
    return () => {
      clearInterval(relire);
      clearTimeout(fin);
    };
  }, [attend, tarde, orgId, queryClient]);

  if (!attend) return null;
  return tarde ? 'tarde' : 'attente';
}
