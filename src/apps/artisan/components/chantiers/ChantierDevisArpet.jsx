/**
 * ChantierDevisArpet.jsx — Arpet
 * ============================================================================
 * Devis faits dans Arpet et acceptés, sur la fiche d'un chantier sans devis Pennylane.
 * Le devis se choisit au passage du lead en « Gagné » ; ici, on le rattache après coup
 * (lead gagné avant son devis) ou on corrige un mauvais choix.
 * ============================================================================
 */
import { useState } from 'react';
import { ChevronRight, FileSignature } from 'lucide-react';
import { toast } from 'sonner';
import { useDevisByLead } from '@hooks/useDevis';
import { useDevisAcceptesMutation } from '@hooks/useDevisAcceptes';
import { usePennylaneEnabled } from '@hooks/useOrgSettings';
import { useCanAccess } from '@hooks/usePermissions';
import { devisAcceptables, devisAcceptes, phraseDevisAcceptes } from '@/lib/devisAuGain';
import { formatEuro } from '@/lib/utils';
import { logger } from '@lib/logger';
import DevisModal from '../devis/DevisModal';
import { DevisAcceptesModal } from '../devis/DevisAcceptesModal';

export function ChantierDevisArpet({ chantier, disabled = false, onUpdated }) {
  const leadId = chantier.lead_id;
  const { quotes, isLoading, error } = useDevisByLead(leadId);
  const { enregistrerDevisAcceptes, enregistrement } = useDevisAcceptesMutation();
  const pennylaneActive = usePennylaneEnabled();
  const { can } = useCanAccess();
  const [choixOuvert, setChoixOuvert] = useState(false);
  const [devisOuvert, setDevisOuvert] = useState(null);

  if (isLoading) return null;
  if (error) return <p className="text-xs text-st-attente">Les devis n’ont pas pu être chargés.</p>;

  const possibles = devisAcceptables(quotes);
  const acceptes = devisAcceptes(quotes);
  const peutChoisir = !disabled && !pennylaneActive && can('devis', 'edit') && possibles.length > 0;
  if (!acceptes.length && !peutChoisir) return null;

  // Un seul devis possible : rien à choisir, un clic le rattache.
  const devisUnique = !acceptes.length && possibles.length === 1 ? possibles[0] : null;
  const libelleChoix = devisUnique ? `Rattacher le devis ${devisUnique.quote_number}`
    : acceptes.length ? 'Changer le devis accepté' : 'Choisir le devis accepté';

  const enregistrer = async (ids) => {
    try {
      const phrase = phraseDevisAcceptes(await enregistrerDevisAcceptes({ leadId, quotes, ids }));
      setChoixOuvert(false);
      onUpdated?.();
      toast.success(phrase ? phrase.replace(/^d/, 'D') : 'Devis retiré du chantier');
    } catch (err) {
      logger.error('[ChantierDevisArpet] enregistrement', err);
      toast.error('Le devis accepté n’a pas pu être enregistré');
    }
  };

  return (
    <div className="space-y-1.5">
      <p className="text-xs text-secondary-500">Devis de ce chantier</p>
      {acceptes.map((q) => (
        <button
          key={q.id}
          type="button"
          onClick={() => setDevisOuvert(q.id)}
          disabled={!can('devis', 'view')}
          className="flex w-full items-center gap-2 rounded-lg border border-secondary-200 bg-white px-3 py-2 text-left text-sm enabled:hover:bg-secondary-50"
        >
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium text-secondary-900">{q.quote_number}</span>
            {q.subject && <span className="text-secondary-500"> · {q.subject}</span>}
          </span>
          <span className="shrink-0 font-semibold tabular-nums text-secondary-900">{formatEuro(Number(q.total_ht) || 0)}</span>
          {can('devis', 'view') && <ChevronRight className="h-4 w-4 shrink-0 text-secondary-400" />}
        </button>
      ))}
      {peutChoisir && (
        <button
          type="button"
          onClick={() => (devisUnique ? enregistrer([devisUnique.id]) : setChoixOuvert(true))}
          disabled={enregistrement}
          className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:text-primary-800"
        >
          <FileSignature className="h-3.5 w-3.5" /> {libelleChoix}
        </button>
      )}

      {/* `contents` : l'écart de la liste ne décale pas les fenêtres */}
      <div className="contents">
        {choixOuvert && (
          <DevisAcceptesModal
            devis={possibles}
            clientName={`${chantier.last_name || ''} ${chantier.first_name || ''}`.trim()}
            libelleValider="Enregistrer"
            loading={enregistrement}
            onClose={() => setChoixOuvert(false)}
            onValider={enregistrer}
          />
        )}
        {devisOuvert && <DevisModal quoteId={devisOuvert} leadId={leadId} onClose={() => setDevisOuvert(null)} onStatusChange={onUpdated} />}
      </div>
    </div>
  );
}
