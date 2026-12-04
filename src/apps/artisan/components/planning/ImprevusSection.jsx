/**
 * ImprevusSection.jsx — zone « Un imprévu ? » de la fenêtre d'un RDV (édition au repos).
 * Deux gestes avec motif obligatoire : décaler (assistant de créneau) et annuler
 * (écran de confirmation). Corriger une saisie reste « Modifier le RDV », sans motif.
 */
import { CalendarClock, Ban } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * @param {object} props
 * @param {() => void} props.onDecaler
 * @param {() => void} props.onAnnuler
 */
export function ImprevusSection({ onDecaler, onAnnuler }) {
  return (
    <div className="rounded-lg border border-secondary-200 bg-secondary-50 px-3 py-2.5">
      <p className="text-sm font-semibold text-secondary-900 mb-2">Un imprévu ?</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" className="mdh-tactile" onClick={onDecaler}>
          <CalendarClock aria-hidden="true" />
          Décaler le RDV…
        </Button>
        <Button type="button" variant="secondary" size="sm" className="mdh-tactile" onClick={onAnnuler}>
          <Ban aria-hidden="true" />
          Annuler le RDV…
        </Button>
      </div>
    </div>
  );
}

export default ImprevusSection;
