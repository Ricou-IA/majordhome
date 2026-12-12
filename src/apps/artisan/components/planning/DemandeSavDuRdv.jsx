/**
 * DemandeSavDuRdv.jsx — la demande SAV de la carte, lue dans la fenêtre de son RDV.
 * Le RDV ne porte ni la description du problème ni l'urgence : elles vivent sur la carte
 * SAV (source unique). La fenêtre les relit ici, pour que la personne qui ouvre le RDV au
 * planning sache pourquoi elle se déplace sans ouvrir la fiche SAV.
 */

import { useQuery } from '@tanstack/react-query';
import { savService } from '@services/sav.service';
import { entretienSavKeys } from '@hooks/cacheKeys';
import { DemandeSavSection } from './DemandeSavSection';

/**
 * @param {object} p
 * @param {string} p.orgId  org core (clé de cache)
 * @param {string} p.interventionId  carte liée au RDV
 */
export function DemandeSavDuRdv({ orgId, interventionId }) {
  const { data: carte, isLoading, error } = useQuery({
    queryKey: entretienSavKeys.card(orgId, interventionId),
    queryFn: async () => {
      const { data, error: err } = await savService.getCardById(interventionId);
      if (err) throw err;
      return data;
    },
    enabled: !!orgId && !!interventionId,
  });

  if (isLoading) return <div className="h-20 rounded-lg bg-secondary-100 animate-pulse" aria-hidden="true" />;
  if (error) {
    return (
      <p className="rounded-lg border border-secondary-200 px-3 py-2 text-xs text-st-alerte">
        La demande SAV de ce RDV n’a pas pu être lue.
      </p>
    );
  }
  if (!carte || carte.intervention_type !== 'sav') return null;

  return <DemandeSavSection mode="lecture" description={carte.sav_description} urgence={carte.sav_urgency} />;
}

export default DemandeSavDuRdv;
