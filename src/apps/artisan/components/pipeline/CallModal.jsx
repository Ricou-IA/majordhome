/**
 * CallModal.jsx - Majord'home Artisan
 * ============================================================================
 * Qualifie un appel ou une relance : date et résultat (Pas de réponse / À rappeler).
 * ============================================================================
 */

import { useState } from 'react';
import { Phone, PhoneOff, PhoneForwarded } from 'lucide-react';
import { aujourdhuiIso } from '@/lib/datesFr';
import { FenetreQualification, ChampDate } from '../shared/FenetreQualification';

const CALL_RESULTS = [
  { value: 'no_answer', label: 'Pas de réponse', icon: PhoneOff, color: 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100 ring-red-400' },
  { value: 'callback', label: 'À rappeler', icon: PhoneForwarded, color: 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 ring-amber-400' },
];

function CallForm({ onClose, onConfirm, loading, title, variant }) {
  const [date, setDate] = useState(() => aujourdhuiIso());
  const [result, setResult] = useState('');

  return (
    <FenetreQualification
      icon={Phone}
      ton={variant === 'followup' ? 'purple' : 'amber'}
      titre={title}
      libelleValider="Enregistrer l'appel"
      loading={loading}
      disabled={!result}
      onClose={onClose}
      onValider={() => onConfirm({ date, result })}
    >
      <ChampDate libelle="Date de l'appel" value={date} onChange={setDate} />
      <div>
        <p className="block text-sm font-medium text-secondary-700 mb-1.5">Résultat de l&apos;appel</p>
        <div className="grid grid-cols-2 gap-2">
          {CALL_RESULTS.map(({ value, label, icon: Icon, color }) => (
            <button
              key={value}
              type="button"
              aria-pressed={result === value}
              onClick={() => setResult(value)}
              className={`flex items-center gap-2 px-3 py-3 rounded-lg border text-sm font-medium transition-all ${
                result === value ? `${color} ring-2 ring-offset-1` : 'border-secondary-200 bg-white text-secondary-600 hover:bg-secondary-50'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
    </FenetreQualification>
  );
}

export function CallModal({ isOpen, onClose, onConfirm, loading = false, title = 'Enregistrer un appel', variant = 'call' }) {
  if (!isOpen) return null;
  return <CallForm {...{ onClose, onConfirm, loading, title, variant }} />;
}
