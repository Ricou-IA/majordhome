/**
 * QuoteModal.jsx - Majord'home Artisan
 * ============================================================================
 * Qualifie l'envoi d'un devis : montant HT et date d'envoi. Servie par le pipeline
 * et par le kanban des SAV (`clientName`). Montée à l'ouverture seulement : chaque
 * carte part de son propre montant, jamais de celui de la carte précédente.
 * ============================================================================
 */

import { useState } from 'react';
import { FileText } from 'lucide-react';
import { aujourdhuiIso } from '@/lib/datesFr';
import { FenetreQualification, ChampDate, ChampMontantHT } from '../shared/FenetreQualification';

function QuoteForm({ onClose, onConfirm, loading, defaultAmount, clientName, placeholder }) {
  const [date, setDate] = useState(() => aujourdhuiIso());
  const [amount, setAmount] = useState(defaultAmount ? String(defaultAmount) : '');

  return (
    <FenetreQualification
      icon={FileText}
      ton="orange"
      titre="Devis envoyé"
      sousTitre={clientName}
      libelleValider="Valider le devis"
      loading={loading}
      onClose={onClose}
      onValider={() => onConfirm({ date, amount: amount ? parseFloat(amount) : null })}
    >
      <ChampMontantHT value={amount} onChange={setAmount} placeholder={placeholder} autoFocus />
      <ChampDate libelle="Date d'envoi" value={date} onChange={setDate} />
    </FenetreQualification>
  );
}

export function QuoteModal({ isOpen, onClose, onConfirm, loading = false, defaultAmount = '', clientName = '', placeholder = 'Ex : 8 500' }) {
  if (!isOpen) return null;
  return <QuoteForm {...{ onClose, onConfirm, loading, defaultAmount, clientName, placeholder }} />;
}
