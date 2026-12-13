// src/shared/hooks/useStripeSecrets.js
// État (présente / absente) des deux secrets Stripe de la mensualisation et écriture dans le coffre.
// Seul l'état entre dans le cache React Query : la valeur saisie n'y passe jamais (pas de useMutation,
// dont le cache garderait les variables) : l'écriture est un appel direct au service.
import { useState, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapResult } from '@/lib/serviceHelpers';
import { useAuth } from '@contexts/AuthContext';
import { stripeSecretsService, CLES_STRIPE } from '@services/stripeSecrets.service';

const cleEtat = (orgId) => ['stripe-secrets', orgId, 'etat'];

export function useStripeSecrets() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();

  const etatQuery = useQuery({
    queryKey: cleEtat(orgId),
    queryFn: async () => {
      const [cle, webhook] = await Promise.all([
        stripeSecretsService.etat(orgId, CLES_STRIPE.restrictedKey),
        stripeSecretsService.etat(orgId, CLES_STRIPE.webhookSecret),
      ]);
      if (cle.error) throw cle.error;
      if (webhook.error) throw webhook.error;
      return { restrictedKey: cle.data, webhookSecret: webhook.data };
    },
    enabled: !!orgId,
    staleTime: 60_000,
  });

  const [isDefinissant, setIsDefinissant] = useState(false);
  const definir = useCallback(async (cle, valeur) => {
    setIsDefinissant(true);
    try {
      await unwrapResult(stripeSecretsService.definir(orgId, cle, valeur));
      await queryClient.invalidateQueries({ queryKey: cleEtat(orgId) });
    } finally {
      setIsDefinissant(false);
    }
  }, [orgId, queryClient]);

  return {
    orgId,
    etat: etatQuery.data ?? null,
    isLoadingEtat: etatQuery.isLoading,
    etatError: etatQuery.error,
    definir,
    isDefinissant,
  };
}
