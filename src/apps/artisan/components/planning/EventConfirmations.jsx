/**
 * EventConfirmations.jsx
 * ============================================================================
 * Sous-composants de confirmation : annulation et suppression de RDV
 * Extraits de EventModal.jsx
 * ============================================================================
 */

import { useState } from 'react';
import { Ban, Trash2, Loader2, AlertTriangle } from 'lucide-react';
import { validerImprevu } from '@/lib/imprevus';
import { MotifImprevuField } from './MotifImprevuField';

// ============================================================================
// ANNULATION (motif obligatoire : zone « Un imprévu ? »)
// ============================================================================

/**
 * @param {object} props
 * @param {(saisie: { motif: string, commentaire: string }) => void} props.onConfirm
 * @param {() => void} props.onBack
 * @param {boolean} props.isSaving
 * @param {string[]} [props.avertissements]  client prévenu, chantier qui repasse à planifier…
 */
export function CancelConfirmation({ onConfirm, onBack, isSaving, avertissements = [] }) {
  const [saisie, setSaisie] = useState({ motif: null, commentaire: '' });
  const [tente, setTente] = useState(false);
  const verdict = validerImprevu(saisie);

  const confirmer = () => {
    setTente(true);
    if (verdict.ok) onConfirm(saisie);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 p-3 bg-st-attente-bg rounded-lg">
        <Ban className="w-5 h-5 text-st-attente flex-shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-medium text-secondary-900">Annuler ce rendez-vous ?</p>
          <p className="text-sm text-secondary-700">Il restera visible sur le planning, barré, avec son motif.</p>
        </div>
      </div>

      {avertissements.filter(Boolean).map((texte) => (
        <p key={texte} className="flex items-start gap-2 text-sm text-st-attente bg-st-attente-bg rounded-lg px-3 py-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          {texte}
        </p>
      ))}

      <MotifImprevuField
        valeur={saisie}
        onChange={setSaisie}
        question="Pourquoi annuler ?"
        erreur={tente ? verdict.erreur : null}
      />

      <div className="flex items-center gap-3 justify-end">
        <button
          onClick={onBack}
          className="px-4 py-2 text-sm text-secondary-700 hover:bg-secondary-100 rounded-lg transition-colors"
        >
          Retour
        </button>
        <button
          onClick={confirmer}
          disabled={isSaving || (tente && !verdict.ok)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Ban className="w-4 h-4" />}
          Confirmer l&apos;annulation
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// SUPPRESSION
// ============================================================================

export function DeleteConfirmation({ appointmentSubject, onConfirm, onBack, isSaving }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 p-3 bg-red-50 border border-red-200 rounded-lg">
        <Trash2 className="w-5 h-5 text-red-600 flex-shrink-0" />
        <div>
          <p className="text-sm font-medium text-red-800">Supprimer ce rendez-vous ?</p>
          <p className="text-sm text-red-600">
            {appointmentSubject
              ? `"${appointmentSubject}" sera définitivement supprimé.`
              : 'Ce rendez-vous sera définitivement supprimé.'
            }
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3 justify-end">
        <button
          onClick={onBack}
          className="px-4 py-2 text-sm text-secondary-700 hover:bg-secondary-100 rounded-lg transition-colors"
        >
          Retour
        </button>
        <button
          onClick={onConfirm}
          disabled={isSaving}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors"
        >
          {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
          Supprimer définitivement
        </button>
      </div>
    </div>
  );
}
