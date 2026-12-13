// src/shared/hooks/useGocardlessSecrets.js
// État (présente / absente) des deux secrets GoCardless et écriture dans le Vault.
// Seul l'état entre dans le cache React Query : la valeur saisie n'y passe jamais (pas de useMutation,
// dont le cache garderait les variables) : l'écriture est un appel direct au service.
import { useState, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapResult } from '@/lib/serviceHelpers';
import { useAuth } from '@contexts/AuthContext';
import { gocardlessSecretsService, CLES_GOCARDLESS } from '@services/gocardlessSecrets.service';

const cleEtat = (orgId) => ['gocardless-secrets', orgId, 'etat'];

export function useGocardlessSecrets() {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const queryClient = useQueryClient();

  const etatQuery = useQuery({
    queryKey: cleEtat(orgId),
    queryFn: async () => {
      const [jeton, webhook] = await Promise.all([
        gocardlessSecretsService.etat(orgId, CLES_GOCARDLESS.accessToken),
        gocardlessSecretsService.etat(orgId, CLES_GOCARDLESS.webhookSecret),
      ]);
      if (jeton.error) throw jeton.error;
      if (webhook.error) throw webhook.error;
      return { accessToken: jeton.data, webhookSecret: webhook.data };
    },
    enabled: !!orgId,
    staleTime: 60_000,
  });

  const [isDefinissant, setIsDefinissant] = useState(false);
  const definir = useCallback(async (cle, valeur) => {
    setIsDefinissant(true);
    try {
      await unwrapResult(gocardlessSecretsService.definir(orgId, cle, valeur));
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
