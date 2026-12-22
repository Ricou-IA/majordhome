/**
 * BlocAides.jsx — bouton « Calculer les aides » de la saisie du devis, sous les lignes. Module Aides ouvert et travaux
 * chiffrés seulement : la prime se calcule sur le coût des travaux.
 */

import { useState } from 'react';
import { Leaf } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useClient } from '@hooks/useClients';
import { moduleActif } from '@/lib/modules';
import { familleDe } from '@/lib/devisConfig.js';
import { coutTravauxTtc, estLigneAide } from '@/lib/devisAides.js';
import FenetreAides from './FenetreAides';

/**
 * @param {{ lead?: object, family?: string, lines: object[], setLines: (maj: (prev: object[]) => object[]) => void,
 *   remiseGlobale: number|string, devisConfig: object, saisieAides: ReturnType<typeof import('./useSaisieAides').useSaisieAides> }} p
 *   `family` = libellé ou clé du type de devis
 */
export default function BlocAides({ lead, family, lines, setLines, remiseGlobale, devisConfig, saisieAides }) {
  const { settings } = useOrgSettings();
  const [ouvert, setOuvert] = useState(false);
  const actif = moduleActif(settings, 'aides');
  const { client, isLoading } = useClient(actif ? lead?.client_id : null);
  const coutTtc = coutTravauxTtc(lines, remiseGlobale);
  if (!actif || !(coutTtc > 0)) return null;

  return (
    <div>
      <Button variant="secondary" onClick={() => setOuvert(true)} disabled={isLoading || saisieAides.isLoading}>
        <Leaf aria-hidden="true" /> {lines.some(estLigneAide) ? 'Recalculer les aides' : 'Calculer les aides'}
      </Button>
      {ouvert && (
        <FenetreAides client={client} lead={lead} famille={familleDe(devisConfig, family)?.key} coutTtc={coutTtc}
          delegataires={devisConfig.cee.delegataires} setLines={setLines} saisie={saisieAides.saisie} onAjoutee={saisieAides.setAjoutee}
          onClose={(form) => { saisieAides.setBrouillon(form); setOuvert(false); }} />
      )}
    </div>
  );
}
