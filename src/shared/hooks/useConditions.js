import { useQuery } from '@tanstack/react-query';
import { conditionsKeys } from '@hooks/cacheKeys';
import { unwrapResult } from '@lib/serviceHelpers';
import { conditionsService } from '@services/conditions.service';

/**
 * Conditions de vente en vigueur (les mêmes pour toutes les entreprises). `conditions` null : rien de publié,
 * ou lecture en échec (`error`). L'écran n'en décide pas seul : la base refuse sans l'acceptation.
 */
export function useConditions() {
  const { data: conditions = null, isLoading, error, refetch } = useQuery({
    queryKey: conditionsKeys.enVigueur(),
    queryFn: () => unwrapResult(conditionsService.getEnVigueur()),
    staleTime: 60 * 60_000,
    retry: 1,
  });
  return { conditions, isLoading, error, refetch };
}
