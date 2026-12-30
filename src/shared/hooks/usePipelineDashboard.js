/**
 * usePipelineDashboard.js — données + chiffres du Dashboard du pipeline.
 * Lecture : `pipelineDashboard.service` (paginée). Calcul : `src/lib/pipelineDashboard.js`.
 * Qui n'a que « ses » leads n'a que ses chiffres ; tant que son périmètre n'est pas
 * connu, rien n'est affiché (jamais les chiffres de toute l'entreprise par défaut).
 */

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { pipelineDashboardService } from '@services/pipelineDashboard.service';
import { unwrapResult } from '@lib/serviceHelpers';
import { buildPipelineDashboard, debutDesDonnees, devisDepuisLeads } from '@lib/pipelineDashboard';
import { useLeadCommercials, useLeadSources } from './useLeads';
import { useDroits } from './useDroits';
import { usePennylaneEnabled } from './useOrgSettings';
import { pipelineDashboardKeys } from './cacheKeys';
import { aujourdhuiIso } from '@/lib/datesFr';
import { phrasePortee } from '@/lib/perimetre';

/**
 * @param {{ mois: string[], sourceIds: string[], enabled?: boolean }} filtres
 *   `enabled` faux ⇒ aucune lecture, `dashboard` reste null (page d'accueil d'un rôle sans pipeline).
 *   Suit le droit « Leads : voir » : les siens pour qui n'en voit que les siens (`perimetreReduit`).
 * @returns {{ dashboard: Object|null, commercials: Object[], isLoading: boolean, error: Error|null, refetch: Function, perimetreReduit: boolean, phraseDroits: string|null }}
 */
export function usePipelineDashboard({ mois, sourceIds, enabled = true }) {
  const { organization } = useAuth();
  const orgId = organization?.id;
  const depuis = debutDesDonnees(mois);

  const { commercials } = useLeadCommercials(orgId);
  const { sources } = useLeadSources();
  const pennylaneActive = usePennylaneEnabled();

  const query = useQuery({
    queryKey: pipelineDashboardKeys.data(orgId, depuis),
    queryFn: () => unwrapResult(pipelineDashboardService.getData(orgId, depuis)),
    enabled: !!orgId && enabled,
    staleTime: 60_000,
  });

  const { voir, moi, enAttente: droitsEnAttente, inconnu } = useDroits('pipeline');
  const perimetreReduit = voir !== 'tous';

  const moisCle = mois.join(',');
  const sourcesCle = sourceIds.join(',');
  const dashboard = useMemo(() => {
    if (!query.data || droitsEnAttente) return null;
    const { leads, cards, rdvs, devis } = query.data;
    return buildPipelineDashboard({
      leads,
      cards,
      rdvs,
      // Org sans Pennylane : pas de devis rattachés, la date d'envoi est sur le lead.
      devis: pennylaneActive ? devis : devisDepuisLeads(leads),
      commercials,
      sources,
      mois: moisCle.split(','),
      sourceIds: sourcesCle ? sourcesCle.split(',') : [],
      aujourdhui: aujourdhuiIso(),
      // Sans fiche commerciale : aucun lead, jamais ceux de toute l'entreprise.
      seulsCommerciaux: perimetreReduit ? moi.fiches : null,
    });
  }, [query.data, droitsEnAttente, pennylaneActive, commercials, sources, moisCle, sourcesCle, perimetreReduit, moi.fiches]);

  return {
    dashboard,
    commercials,
    isLoading: enabled && (query.isLoading || droitsEnAttente),
    error: query.error || null,
    refetch: query.refetch,
    perimetreReduit,
    phraseDroits: phrasePortee('leads', { portee: voir, moi, inconnu }),
  };
}
