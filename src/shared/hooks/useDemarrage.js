import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { demarrageKeys } from '@hooks/cacheKeys';
import { demarrageService } from '@services/demarrage.service';
import { etapesDeDemarrage, demarrageTermine } from '@/lib/organisation/demarrage';

/**
 * Encadré « Pour bien démarrer » : les réglages de l'entreprise + les quatre faits de la base,
 * assemblés par `etapesDeDemarrage` (seul calcul). Administrateur seulement.
 * Faits en chargement, refusés ou en panne ⇒ `null` : leurs étapes sont inconnues, rien n'est dit terminé.
 * @returns {{ etapes: Array<{ cle: string, titre: string, detail: string, vers: string, fait: boolean|null }>, termine: boolean, pret: boolean }}
 */
export function useDemarrage() {
  const { organization, isOrgAdmin } = useAuth();
  const orgId = organization?.id;
  const { settings, isLoading } = useOrgSettings();

  const { data: faits = null } = useQuery({
    queryKey: demarrageKeys.etat(orgId),
    queryFn: async () => {
      const { data, error } = await demarrageService.getEtat();
      if (error) throw error;
      return data;
    },
    enabled: !!orgId && isOrgAdmin,
    staleTime: 0,
    retry: 1,
  });

  const etapes = useMemo(() => etapesDeDemarrage(settings, faits), [settings, faits]);
  return { etapes, termine: demarrageTermine(etapes), pret: !!orgId && !isLoading };
}
