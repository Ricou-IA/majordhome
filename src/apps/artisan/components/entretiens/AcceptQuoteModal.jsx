/**
 * AcceptQuoteModal.jsx - Majord'home Artisan
 * ============================================================================
 * Ouverte quand une carte SAV passe de « Devis envoyé » à « Pièces commandées » :
 * date d'acceptation du devis, son montant en rappel.
 * ============================================================================
 */

import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { aujourdhuiIso } from '@/lib/datesFr';
import { formatEuro } from '@/lib/utils';
import { FenetreQualification, ChampDate } from '../shared/FenetreQualification';

function AcceptQuoteForm({ onClose, onConfirm, loading, clientName, devisAmount }) {
  const [date, setDate] = useState(() => aujourdhuiIso());

  return (
    <FenetreQualification
      icon={CheckCircle2}
      ton="amber"
      titre="Devis accepté"
      sousTitre={clientName}
      libelleValider="Confirmer l'acceptation"
      loading={loading}
      onClose={onClose}
      onValider={() => onConfirm({ date })}
    >
      {devisAmount > 0 && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-3 flex items-center justify-between">
          <span className="text-sm text-green-700">Montant du devis</span>
          <span className="text-sm font-bold text-green-800">{formatEuro(devisAmount)}</span>
        </div>
      )}
      <ChampDate libelle="Date d'acceptation" value={date} onChange={setDate} autoFocus />
    </FenetreQualification>
  );
}

export function AcceptQuoteModal({ isOpen, onClose, onConfirm, loading = false, clientName = '', devisAmount = null }) {
  if (!isOpen) return null;
  return <AcceptQuoteForm {...{ onClose, onConfirm, loading, clientName, devisAmount }} />;
}
