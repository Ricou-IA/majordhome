/**
 * useDroits.js — Arpet
 * ============================================================================
 * Droits sur une ressource dont les objets ont un propriétaire (leads, chantiers, entretiens, SAV).
 *   const { voir, peut, moi, enAttente } = useDroits('pipeline');
 *   filtrerParPortee(leads, voir, (l) => leadEstLeMien(l, moi))
 *   peut('edit', leadEstLeMien(lead, moi))
 *
 * `enAttente` : ne rien afficher ni conclure tant qu'il est vrai (droits ou périmètre en cours de lecture).
 * `inconnu` : le périmètre n'a pas pu être lu ; l'écran le dit (phrasePortee), il n'invente pas « aucun ».
 * ============================================================================
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { useCanAccess } from '@hooks/usePermissions';
import { perimetreService } from '@services/perimetre.service';
import { perimetreKeys } from '@hooks/cacheKeys';
import { unwrapResult } from '@/lib/serviceHelpers';
import { actionDuRegistre } from '@/lib/permissionsRegistry';
import { PERSONNE, peutSur } from '@/lib/perimetre';

const ACTIONS_A_PORTEE = ['view', 'edit', 'receptionner'];

export function useDroits(resource) {
  const { organization, user } = useAuth();
  const orgId = organization?.id;
  const userId = user?.id || null;
  const { portee, permissionsLoading } = useCanAccess();

  // Lu seulement s'il sert : un administrateur ou un responsable n'a pas à savoir ce qui est « à lui ».
  const besoin = ACTIONS_A_PORTEE.some((a) => actionDuRegistre(resource, a)?.portees && portee(resource, a) === 'siens');
  const query = useQuery({
    queryKey: perimetreKeys.moi(orgId, userId),
    queryFn: () => unwrapResult(perimetreService.getMoi(orgId)),
    enabled: !!orgId && !!userId && besoin,
    staleTime: 60_000,
  });

  const moi = useMemo(() => ({ ...PERSONNE, ...(query.data || {}), userId }), [query.data, userId]);
  const peut = useCallback((action, estLeMien) => peutSur(portee(resource, action), estLeMien), [portee, resource]);

  return {
    voir: portee(resource, 'view'),
    peut,
    moi,
    enAttente: permissionsLoading || (besoin && query.isLoading),
    inconnu: besoin && !!query.error,
  };
}

/**
 * Nombre de leads attribués à un membre (fiche d'un membre, administrateur). `nbLeads` : null tant qu'il n'est pas
 * lu, ou illisible : l'écran n'en dit rien, il n'invente pas « aucun ».
 */
export function useLeadsAttribues(orgId, userId) {
  const { data } = useQuery({
    queryKey: perimetreKeys.leads(orgId, userId),
    queryFn: () => unwrapResult(perimetreService.compterLeads(orgId, userId)),
    enabled: !!orgId && !!userId,
  });
  return { nbLeads: data ?? null };
}
