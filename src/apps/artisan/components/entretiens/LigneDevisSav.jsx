/**
 * LigneDevisSav.jsx — un devis de la carte SAV : la ligne (ouvre le devis) et ses gestes directs
 * (Eric 2026-12-12 : « des boutons pour avoir le devis directement, le renvoyer et le modifier »).
 * Ce qui est offert vient de `gestesLigneDevis` (src/lib/savDevis.js). Envoyer et Modifier ouvrent
 * directement la saisie du devis (lignes modifiables, envoi dans le pied) ; la ligne ouvre la fiche du devis.
 */
import { useState } from 'react';
import { FileText, Mail, Pencil, Download, CheckCircle } from 'lucide-react';
import { NoterAccordDialog } from '../devis/accord/NoterAccordDialog';
import { toast } from 'sonner';
import { formatEuro, formatDateShortFR } from '@/lib/utils';
import { gestesLigneDevis } from '@/lib/savDevis';
import { useDevisAccord } from '@hooks/useDevisAccord';
import { QUOTE_STATUSES } from '@services/devis.service';

const GESTE = 'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-secondary-700 hover:bg-secondary-100 hover:text-secondary-900 transition-colors';

/**
 * @param {object} props
 * @param {object} props.quote
 * @param {boolean} props.peutModifier droit de modifier la carte ET les devis
 * @param {(mode?: 'edition') => void} props.onOuvrir ouvre la fenêtre du devis (en modification si demandé)
 * @param {() => void} [props.onNote] une réponse reçue autrement vient d'être notée
 */
export function LigneDevisSav({ quote, peutModifier, onOuvrir, onNote }) {
  const { accord, isLoading, error, ouvrirPdf: ouvrir, noter } = useDevisAccord(quote.id);
  const [noterReponse, setNoterReponse] = useState(false);
  const gestes = gestesLigneDevis({ quote, accord: isLoading || error ? undefined : (accord ?? null), peutModifier });
  const statut = QUOTE_STATUSES.find((s) => s.value === quote.status);

  const ouvrirPdf = async () => {
    const res = await ouvrir();
    if (!res.ok) toast.error('Le PDF est introuvable');
    else if (res.repli) toast.info('Le devis signé n’a pas pu être préparé : voici le devis tel qu’envoyé.');
  };

  return (
    <li>
      <button
        type="button"
        onClick={() => onOuvrir()}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-secondary-50 transition-colors"
        title="Ouvrir le devis"
      >
        <FileText className="w-4 h-4 text-secondary-400 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-secondary-900 truncate">
            {quote.quote_number || 'Devis'}
            {quote.subject ? <span className="font-normal text-secondary-500"> · {quote.subject}</span> : null}
          </span>
          <span className="block text-xs text-secondary-400">
            {formatDateShortFR(quote.created_at)}
            {quote.sent_at ? ` · envoyé le ${formatDateShortFR(quote.sent_at)}` : ''}
            {quote.pennylane_quote_id ? ' · dans Pennylane' : ''}
          </span>
        </span>
        {statut && (
          <span className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded border ${statut.color}`}>{statut.label}</span>
        )}
        <span className="shrink-0 text-sm font-semibold tabular-nums text-secondary-900">{formatEuro(Number(quote.total_ht) || 0)} HT</span>
      </button>
      {(gestes.envoyer || gestes.modifier || gestes.noter || gestes.pdf) && (
        <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
          {gestes.envoyer && (
            <button type="button" className={GESTE} onClick={() => onOuvrir('edition')}>
              <Mail className="w-3.5 h-3.5" /> {gestes.envoyer}
            </button>
          )}
          {gestes.modifier && (
            <button type="button" className={GESTE} onClick={() => onOuvrir('edition')}>
              <Pencil className="w-3.5 h-3.5" /> Modifier
            </button>
          )}
          {gestes.noter && (
            <button type="button" className={GESTE} onClick={() => setNoterReponse(true)} title="Le client a répondu par téléphone, sur papier ou par e-mail">
              <CheckCircle className="w-3.5 h-3.5" /> Noter la réponse
            </button>
          )}
          {gestes.pdf && (
            <button type="button" className={GESTE} onClick={ouvrirPdf}>
              <Download className="w-3.5 h-3.5" /> {gestes.pdf.libelle}
            </button>
          )}
        </div>
      )}
      {noterReponse && (
        <NoterAccordDialog numero={quote.quote_number} onClose={() => setNoterReponse(false)} onNoter={noter} onNote={() => onNote?.()} />
      )}
    </li>
  );
}

export default LigneDevisSav;
