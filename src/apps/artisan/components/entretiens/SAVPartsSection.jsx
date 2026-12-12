/**
 * SAVPartsSection.jsx - Majord'home Artisan
 * ============================================================================
 * Section commande de pièces dans la modale SAV.
 * Seulement Commandé / Reçu.
 * Quand "Reçu" → callback auto-transition vers "À planifier".
 *
 * @version 2.0.0 - Sprint 8 Entretien & SAV
 * ============================================================================
 */

import { Package, Check } from 'lucide-react';
import { PARTS_ORDER_STATUSES } from '@services/sav.service';

// Même gabarit que les statuts du devis : c'est le mot et la coche qui disent l'état, pas la couleur.
const ACTIF = 'bg-secondary-800 text-white border-secondary-800';

function StatusButton({ statusValue, currentStatus, onChange, disabled }) {
  const config = PARTS_ORDER_STATUSES.find(s => s.value === statusValue);
  if (!config) return null;
  const isActive = currentStatus === statusValue;
  return (
    <button
      type="button"
      onClick={() => onChange(isActive ? null : statusValue)}
      disabled={disabled}
      aria-pressed={isActive}
      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-all disabled:opacity-50 ${
        isActive ? ACTIF : 'bg-white text-secondary-600 border-secondary-200 hover:bg-secondary-50'
      }`}
    >
      {isActive && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
      {config.label}
    </button>
  );
}

export function SAVPartsSection({ partsOrderStatus, onChange, disabled = false, sansTitre = false }) {
  return (
    <div className="space-y-3">
      {!sansTitre && (
        <h3 className="text-sm font-semibold text-secondary-500 uppercase tracking-wider flex items-center gap-2">
          <Package className="w-4 h-4" />
          Commande pièces
        </h3>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {PARTS_ORDER_STATUSES.map((status) => (
          <StatusButton
            key={status.value}
            statusValue={status.value}
            currentStatus={partsOrderStatus}
            onChange={onChange}
            disabled={disabled}
          />
        ))}
      </div>
    </div>
  );
}

export default SAVPartsSection;
