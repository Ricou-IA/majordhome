/**
 * FusionClientModal.jsx - Majord'home Artisan
 * ============================================================================
 * « Fusionner un doublon dans cette fiche » (administrateur) : choisir la fiche à absorber,
 * lire l'aperçu de la base, puis fusionner. « Inverser » échange la fiche qui reste et
 * la fiche absorbée ; l'aperçu se relit. La base rejuge ses refus à la fusion : un échec
 * laisse la fenêtre ouverte et relit l'aperçu.
 * ============================================================================
 */

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { ArrowLeftRight, GitMerge, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@contexts/AuthContext';
import { CalqueModal } from '@/components/ui/calque-modal';
import { Button } from '@/components/ui/button';
import { clientKeys } from '@hooks/cacheKeys';
import { useClientMerge, useClientMergePreview } from '@hooks/useClientMerge';
import { messageErreurFusion, messageSucces, peutFusionner } from '@/lib/clientMerge';
import { ChoixFicheAAbsorber } from './ChoixFicheAAbsorber';
import { ApercuFusion } from './ApercuFusion';

const TITRE_ID = 'fusion-client-titre';

/**
 * @param {object} props
 * @param {boolean} props.open
 * @param {() => void} props.onClose
 * @param {object} props.client fiche ouverte
 * @param {(resultat: object) => void} props.onFusionnee
 */
export function FusionClientModal({ open, onClose, client, onFusionnee }) {
  const { organization } = useAuth();
  const queryClient = useQueryClient();
  // absorbee = fiche choisie ; inverse = la fiche choisie devient celle qui reste.
  const [choix, setChoix] = useState({ absorbee: null, inverse: false });
  const { fusionner, isMerging } = useClientMerge();

  const survivorId = choix.absorbee ? (choix.inverse ? choix.absorbee.id : client.id) : null;
  const absorbedId = choix.absorbee ? (choix.inverse ? client.id : choix.absorbee.id) : null;
  const { apercu, isLoading, error, reessayer } = useClientMergePreview(survivorId, absorbedId);

  if (!open) return null;

  const fermer = () => {
    if (isMerging) return;
    setChoix({ absorbee: null, inverse: false });
    onClose();
  };

  const confirmer = async () => {
    try {
      const resultat = await fusionner(survivorId, absorbedId, apercu);
      toast.success(messageSucces(resultat));
      setChoix({ absorbee: null, inverse: false });
      onClose();
      onFusionnee?.(resultat);
    } catch (err) {
      toast.error(messageErreurFusion(err));
      // Refus ou panne : la fiche et l'aperçu se relisent (sur une panne, la fusion a pu se faire).
      queryClient.invalidateQueries({ queryKey: clientKeys.all(organization?.id) });
    }
  };

  const etapeApercu = Boolean(choix.absorbee);

  return createPortal(
    <CalqueModal onClose={fermer} titreId={TITRE_ID} fermerAuFond={!isMerging}>
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-secondary-200 px-5 py-3">
          <h3 id={TITRE_ID} className="text-base font-semibold text-secondary-900">Fusionner un doublon dans cette fiche</h3>
          <Button type="button" variant="ghost" size="icon" onClick={fermer} disabled={isMerging} aria-label="Fermer"><X /></Button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {etapeApercu
            ? <ApercuFusion apercu={apercu} isLoading={isLoading} error={error} onReessayer={reessayer} />
            : <ChoixFicheAAbsorber client={client} onChoisir={(fiche) => setChoix({ absorbee: fiche, inverse: false })} />}
        </div>

        {etapeApercu && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-secondary-200 px-5 py-3">
            <Button type="button" variant="secondary" disabled={isMerging} onClick={() => setChoix({ absorbee: null, inverse: false })}>
              Retour
            </Button>
            <Button type="button" variant="secondary" disabled={isMerging} onClick={() => setChoix((c) => ({ ...c, inverse: !c.inverse }))}>
              <ArrowLeftRight aria-hidden="true" />
              Inverser
            </Button>
            <Button type="button" variant="primary" disabled={isMerging || isLoading || !peutFusionner(apercu)} onClick={confirmer}>
              <GitMerge aria-hidden="true" />
              {choix.inverse ? 'Fusionner dans l’autre fiche' : 'Fusionner dans cette fiche'}
            </Button>
          </div>
        )}
      </div>
    </CalqueModal>,
    document.body,
  );
}

export default FusionClientModal;
