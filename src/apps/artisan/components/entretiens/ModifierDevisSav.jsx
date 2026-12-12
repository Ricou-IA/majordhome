/**
 * ModifierDevisSav.jsx — ouvre directement la saisie d'un devis SAV en cours (lignes modifiables, envoi au
 * client dans le pied), sans passer par la fiche du devis (Eric 2026-12-12). Charge le devis et ses lignes,
 * puis rend `CreateDevisModal` en modification.
 */
import { useDevisDetail, useDevisLines } from '@hooks/useDevis';
import { ChargementApp } from '@/components/ui/chargement-app';
import { CalqueModal } from '@/components/ui/calque-modal';
import CreateDevisModal from '../devis/CreateDevisModal';

/**
 * @param {{ quoteId: string, onClose: () => void, onEnregistre?: () => void }} props
 */
export function ModifierDevisSav({ quoteId, onClose, onEnregistre }) {
  const { quote, isLoading: chargementDevis } = useDevisDetail(quoteId);
  const { lines, isLoading: chargementLignes } = useDevisLines(quoteId);

  if (chargementDevis || chargementLignes) {
    return (
      <CalqueModal onClose={onClose} className="flex items-center justify-center bg-black/40">
        <div className="w-full max-w-md rounded-xl bg-white p-6"><ChargementApp sansMenu /></div>
      </CalqueModal>
    );
  }
  if (!quote) return null;

  return (
    <CreateDevisModal
      lead={{
        id: quote.lead_id || null, client_id: quote.client_id || null, first_name: quote.client_display_name || '',
        address: quote.client_address, postal_code: quote.client_postal_code, city: quote.client_city,
        phone: quote.client_phone, email: quote.client_email,
      }}
      devisAModifier={{ quote, lines }}
      onClose={onClose}
      onCreated={() => onEnregistre?.()}
    />
  );
}

export default ModifierDevisSav;
