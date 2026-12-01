/**
 * useBibliotheque.js — lecture de la bibliothèque des documents (RPC `bibliotheque_lire`)
 * ============================================================================
 * `donnees` reste `undefined` tant que la lecture n'a pas réussi : l'écran distingue « en chargement », « en échec »
 * (bandeau, jamais un tableau vide) et « aucun document ».
 * ============================================================================
 */

import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { bibliothequeService } from '@services/bibliotheque.service';
import { bibliothequeKeys } from '@hooks/cacheKeys';

/** `{ donnees, isLoading, error, refetch }` pour l'entreprise courante. */
export function useBibliotheque() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: bibliothequeKeys.all(orgId),
    queryFn: async () => {
      const { data: donnees, error: erreur } = await bibliothequeService.lire(orgId);
      if (erreur) throw erreur;
      return donnees;
    },
    enabled: !!orgId,
    staleTime: 60 * 1000,
  });
  return { donnees: data, isLoading, error, refetch };
}
