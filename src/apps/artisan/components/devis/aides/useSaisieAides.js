/**
 * useSaisieAides — la demande d'aides d'un devis en cours de saisie, reprise à chaque ouverture de la fenêtre de calcul
 * (Eric 2026-12-22 : « il faudrait garder la saisie initiale », revenu compris). Elle est écrite APRÈS le devis, avec la
 * prime ajoutée ; un devis enregistré sans prime efface la sienne. Un échec est dit : le devis existe quoi qu'il arrive.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { useSaisieAidesGardee, useSaisieAidesMutations } from '@hooks/useAides';
import { saisieAEcrire } from '@/lib/aides/demande.js';
import { logger } from '@lib/logger';

/** @param {{ quoteId: string|null, actif: boolean }} p `quoteId` = devis modifié, sinon null ; `actif` = module Aides ouvert */
export function useSaisieAides({ quoteId, actif }) {
  const gardee = useSaisieAidesGardee(quoteId, actif);
  const { garderSaisie } = useSaisieAidesMutations();
  const [brouillon, setBrouillon] = useState(null); // dernière saisie vue à l'écran, même annulée : reprise, jamais écrite
  const [ajoutee, setAjoutee] = useState(null); // saisie de la prime posée dans le devis : la seule écrite

  /** Après l'enregistrement du devis `id`. */
  const enregistrer = async (id, lines) => {
    const saisie = saisieAEcrire({ lines, ajoutee, peutExister: actif && !!quoteId && !gardee.absente });
    if (saisie === undefined) return;
    try {
      await garderSaisie({ quoteId: id, saisie });
    } catch (err) {
      logger.error('[useSaisieAides] enregistrer', err);
      toast.warning(saisie ? 'Devis enregistré, mais la saisie du calcul des aides n’a pas pu être gardée'
        : 'Devis enregistré, mais l’ancienne saisie du calcul des aides n’a pas pu être effacée');
    }
  };

  return { saisie: brouillon ?? gardee.saisie, isLoading: gardee.isLoading, setBrouillon, setAjoutee, enregistrer };
}
