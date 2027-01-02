/**
 * useGainAvecDevis.jsx — le devis accepté, au passage d'un lead en « Gagné » sans Pennylane.
 * Partagé par la fiche du lead et le kanban : `choisirDevisDuGain` lit les devis du lead et,
 * s'il y en a plusieurs, ouvre la fenêtre ; `enregistrerGain` écrit le choix. Deux temps, pour
 * que la fiche enregistre son formulaire entre les deux. `fenetreGain` est à rendre par l'appelant.
 */
import { useCallback, useState } from 'react';
import { devisService } from '@services/devis.service';
import { useDevisAcceptesMutation } from '@hooks/useDevisAcceptes';
import { usePennylaneEnabled } from '@hooks/useOrgSettings';
import { useCanAccess } from '@hooks/usePermissions';
import { gesteAuGain, phraseDevisAcceptes } from '@/lib/devisAuGain';
import { DevisAcceptesModal } from '../devis/DevisAcceptesModal';

const SANS_DEVIS = { ids: [] };

export function useGainAvecDevis() {
  const pennylaneActive = usePennylaneEnabled();
  const { portee } = useCanAccess();
  const { enregistrerDevisAcceptes } = useDevisAcceptesMutation();
  const [question, setQuestion] = useState(null); // { devis, clientName, repondre }

  /** Rejette si les devis n'ont pas pu être lus ; `null` = l'utilisateur a renoncé, le lead ne bouge pas. */
  const choisirDevisDuGain = useCallback(async ({ leadId, clientName }) => {
    // Pennylane porte ses propres devis ; sans droit sur les devis, le lead passe et le devis se rattache au chantier.
    if (pennylaneActive || portee('devis', 'edit') === 'aucun') return SANS_DEVIS;
    const { data: quotes, error } = await devisService.getQuotesByLead(leadId);
    if (error) throw error;
    const { geste, devis } = gesteAuGain(quotes);
    if (geste === 'aucun') return SANS_DEVIS;
    if (geste === 'direct') return { leadId, quotes, ids: devis.map((q) => q.id) };
    const ids = await new Promise((resolve) => {
      setQuestion({ devis, clientName, repondre: (reponse) => { setQuestion(null); resolve(reponse); } });
    });
    return ids && { leadId, quotes, ids };
  }, [pennylaneActive, portee]);

  /** @returns {Promise<string>} « devis DEV-… accepté », vide sans devis */
  const enregistrerGain = useCallback(async (choix) => {
    if (!choix?.ids.length) return '';
    return phraseDevisAcceptes(await enregistrerDevisAcceptes(choix));
  }, [enregistrerDevisAcceptes]);

  const fenetreGain = question && (
    <DevisAcceptesModal
      devis={question.devis}
      clientName={question.clientName}
      libelleValider="Passer en Gagné"
      onClose={() => question.repondre(null)}
      onValider={question.repondre}
    />
  );

  return { choisirDevisDuGain, enregistrerGain, fenetreGain };
}
