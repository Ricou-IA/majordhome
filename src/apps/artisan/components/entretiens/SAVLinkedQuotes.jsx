/**
 * SAVLinkedQuotes.jsx — devis de la carte SAV : liste, création, ouverture (Eric, 2026-11-09 :
 * « que la fiche SAV reprenne la modale de création de devis »).
 *
 * Le devis est créé avec la fenêtre de devis habituelle, fléché vers la carte
 * (`quotes.intervention_id`) et rattaché au client : aucun lead n'est créé, et un devis fléché
 * SAV n'entre jamais dans le pipeline commercial. Le devis s'envoie au client depuis sa fenêtre
 * (e-mail ou lien) ; sa réponse, donnée en ligne, met à jour le devis ET la carte côté serveur
 * (edge `devis-accord`). Ici, `effetDevisSurCarte` ne sert plus que de filet après un changement
 * fait à l'écran (envoi dans Pennylane) : mêmes règles, et rien n'est écrit si la carte y est déjà.
 */

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FilePlus2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useCanAccess } from '@hooks/usePermissions';
import { useDroits } from '@hooks/useDroits';
import { devisEstLeMien } from '@/lib/perimetre';
import { useDevisByIntervention } from '@hooks/useDevis';
import { LigneDevisSav } from './LigneDevisSav';
import { ModifierDevisSav } from './ModifierDevisSav';
import { useEntretienSAVMutations } from '@hooks/useEntretienSAV';
import { devisService } from '@services/devis.service';
import { KANBAN_COLUMNS } from '@services/sav.service';
import { effetDevisSurCarte, leadDepuisCarteSav } from '@/lib/savDevis';
import CreateDevisModal from '../devis/CreateDevisModal';
import DevisModal from '../devis/DevisModal';

/**
 * @param {object} props
 * @param {object} props.item carte SAV à jour (ligne de `majordhome_entretien_sav`)
 * @param {boolean} [props.canEdit]
 * @param {() => void} [props.onUpdated] rafraîchir le kanban (montant et statut de la carte)
 * @param {(devisStatus: string) => void} [props.onCardSynced] statut de devis reporté sur la carte
 * @param {import('react').ReactNode} [props.actions] autres gestes posés sur la ligne de « Créer un devis » (« Ajouter l'entretien »)
 * @param {string | null} [props.devisAOuvrir] devis à ouvrir, demandé par la fiche (bouton « Envoyer le devis »)
 * @param {() => void} [props.onDevisOuvert] la demande d'ouverture a été prise en compte
 */
export function SAVLinkedQuotes({ item, canEdit = true, onUpdated, onCardSynced, actions = null, devisAOuvrir = null, onDevisOuvert }) {
  const { can } = useCanAccess();
  const { peut: peutSurDevis, moi } = useDroits('devis');
  // Le détail d'un devis (prix, marge) suit le droit « devis.view » : un technicien ne l'a pas par défaut.
  const peutVoir = can('devis', 'view');
  const { quotes, isLoading } = useDevisByIntervention(peutVoir ? item.id : null);
  const { updateFields, updateWorkflowStatus } = useEntretienSAVMutations();
  const [showCreate, setShowCreate] = useState(false);
  const [openQuoteId, setOpenQuoteId] = useState(null);
  // Devis en cours : « Envoyer » et « Modifier » ouvrent directement la saisie (lignes et envoi au même endroit) ;
  // la ligne elle-même ouvre la fiche du devis (lecture, accord, menu « … »).
  const [edition, setEdition] = useState(false);

  const peutCreer = canEdit && can('devis', 'create');
  const peutModifier = useCallback(
    (quote) => canEdit && peutSurDevis('edit', devisEstLeMien(quote, moi)),
    [canEdit, peutSurDevis, moi],
  );

  // La fiche demande l'ouverture d'un devis (bouton « Envoyer le devis ») : l'envoi au client se fait
  // dans la fenêtre du devis, seule voie d'envoi.
  useEffect(() => {
    if (!devisAOuvrir) return;
    if (isLoading) return; // on attend la liste : elle dit si ce devis se modifie ou se lit
    if (peutVoir) { setEdition(peutModifier(quotes.find((q) => q.id === devisAOuvrir))); setOpenQuoteId(devisAOuvrir); }
    onDevisOuvert?.();
  }, [devisAOuvrir, peutVoir, peutModifier, quotes, isLoading, onDevisOuvert]);

  // Reporte sur la carte le statut du devis qui vient de changer. Le devis est relu en base :
  // la fenêtre de devis ne dit pas ce qui a changé, et il peut avoir été supprimé.
  const reporterSurCarte = async (quoteId) => {
    const { data: quote, error } = await devisService.getQuoteById(quoteId);
    if (error || !quote) { onUpdated?.(); return; }
    const { devisStatus, workflow } = effetDevisSurCarte(item, quote, quotes);
    if (!devisStatus && !workflow) { onUpdated?.(); return; }
    try {
      if (devisStatus) await updateFields(item.id, { devis_status: devisStatus });
      if (workflow) await updateWorkflowStatus(item.id, workflow);
      const colonne = workflow ? KANBAN_COLUMNS.find((c) => c.value === workflow)?.label : null;
      toast.success(colonne ? `Carte SAV passée en « ${colonne} »` : 'Statut du devis reporté sur la carte SAV');
      if (devisStatus) onCardSynced?.(devisStatus);
    } catch {
      // Toast d'erreur déjà émis par la mutation (useEntretienSAVMutations) ; le devis, lui, a bien changé.
    } finally {
      onUpdated?.();
    }
  };

  if (!peutVoir && !peutCreer) return actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null;

  return (
    <div className="space-y-2">
      {isLoading && (
        <div className="flex items-center gap-2 text-xs text-secondary-400"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Chargement des devis…</div>
      )}

      {quotes.length > 0 && (
        <ul className="rounded-lg border border-secondary-200 divide-y divide-secondary-100">
          {quotes.map((quote) => (
            <LigneDevisSav
              key={quote.id} quote={quote} peutModifier={peutModifier(quote)} onNote={() => onUpdated?.()}
              onOuvrir={(mode) => { setEdition(mode === 'edition'); setOpenQuoteId(quote.id); }}
            />
          ))}
        </ul>
      )}

      {(peutCreer || actions) && (
      <div className="flex flex-wrap items-center gap-2">
      {peutCreer && (
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          disabled={!item.client_id}
          title={item.client_id ? 'Créer un devis pour ce SAV' : 'La carte n’est liée à aucun client'}
          className={quotes.length > 0
            // Un devis existe déjà : en créer un autre est accessoire (les gestes du devis sont sur sa ligne)
            ? 'inline-flex items-center gap-1.5 px-2 py-1.5 text-sm text-secondary-600 hover:text-secondary-900 hover:underline disabled:opacity-50 disabled:cursor-not-allowed'
            : 'inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-blue-300 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed'}
        >
          <FilePlus2 className="w-4 h-4" />
          {quotes.length > 0 ? 'Créer un autre devis' : 'Créer un devis'}
        </button>
      )}
      {actions}
      </div>
      )}

      {/* Fenêtres de devis rendues hors de la fiche SAV (portail) : son corps défile, et une
          fenêtre plein écran imbriquée dans un conteneur qui défile dépend de ses ancêtres. */}
      {showCreate && createPortal(
        <CreateDevisModal
          lead={leadDepuisCarteSav(item)}
          interventionId={item.id}
          onClose={() => setShowCreate(false)}
          // Créé (et peut-être envoyé depuis la saisie : la carte est alors mise à jour côté serveur) : on relit.
          onCreated={() => onUpdated?.()}
        />,
        document.body,
      )}

      {openQuoteId && edition && createPortal(
        <ModifierDevisSav
          quoteId={openQuoteId}
          onClose={() => { setOpenQuoteId(null); onUpdated?.(); }}
          onEnregistre={() => reporterSurCarte(openQuoteId)}
        />,
        document.body,
      )}

      {openQuoteId && !edition && createPortal(
        <DevisModal
          quoteId={openQuoteId}
          onClose={() => { setOpenQuoteId(null); onUpdated?.(); }}
          onStatusChange={() => reporterSurCarte(openQuoteId)}
        />,
        document.body,
      )}
    </div>
  );
}

export default SAVLinkedQuotes;
