/**
 * SectionEvenement.jsx — bloc « Événement » de la fenêtre d'un RDV (édition au repos).
 * Eric 2026-12-04 : date et heure, confirmation au client et imprévu dans un seul bloc.
 *   - en tête : quand (date, horaire, durée), « Modifier le RDV » (corriger une saisie, sans
 *     motif) et « Programmer une suite » ;
 *   - au milieu : la confirmation au client (ConfirmationClientSection, passée par l'appelant) ;
 *   - en pied : « Un imprévu ? » — décaler ou annuler, avec motif (useImprevusRdv).
 * Présentation seule : les gestes viennent d'EventModal.
 */
import { CalendarDays, CalendarClock, CalendarPlus, Ban } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatDateLongueFR } from '@/lib/datesFr';
import { formatDuree } from '@/lib/dureeFr';

/**
 * @param {object} props
 * @param {{ scheduled_date?: string, scheduled_start?: string, scheduled_end?: string, duration_minutes?: number|string }} props.formData
 * @param {boolean} [props.isCancelled]  RDV annulé : date seule, aucun geste
 * @param {(() => void)|null} [props.onCorriger]  « Modifier le RDV »
 * @param {(() => void)|null} [props.onSuite]     « Programmer une suite » (null = non proposé)
 * @param {(() => void)|null} [props.onDecaler]   imprévu : décaler avec motif
 * @param {(() => void)|null} [props.onAnnuler]   imprévu : annuler avec motif
 * @param {import('react').ReactNode} [props.confirmation]  ligne de confirmation au client
 */
export function SectionEvenement({
  formData, isCancelled = false, onCorriger = null, onSuite = null, onDecaler = null, onAnnuler = null, confirmation = null,
}) {
  const horaire = [formData.scheduled_start, formData.scheduled_end].filter(Boolean).join(' – ');
  const duree = formData.duration_minutes ? formatDuree(Number(formData.duration_minutes)) : '';
  const avecGestes = !isCancelled && (onCorriger || onSuite);
  const avecImprevu = !isCancelled && (onDecaler || onAnnuler);

  return (
    <Card as="section" className="overflow-hidden" aria-labelledby="evenement-titre">
      <div className="px-4 pt-4 pb-3">
        <h3 id="evenement-titre" className="mb-2 flex items-center gap-2 text-sm font-semibold text-secondary-900">
          <CalendarDays className="h-4 w-4 text-secondary-500" aria-hidden="true" />
          Événement
        </h3>
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <p className={`font-display text-section text-secondary-900 first-letter:uppercase ${isCancelled ? 'line-through decoration-secondary-400' : ''}`}>
              {formatDateLongueFR(formData.scheduled_date) || '—'}
            </p>
            {(horaire || duree) && (
              <p className="mt-0.5 text-sm text-secondary-600 tabular-nums">
                {[horaire, duree].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          {avecGestes && (
            <div className="flex flex-wrap items-center gap-2">
              {onCorriger && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onCorriger}
                  title="Corriger la date, l’heure ou la personne (erreur de saisie). Pour un imprévu, « Décaler le RDV… »."
                >
                  <CalendarClock aria-hidden="true" />
                  Modifier le RDV
                </Button>
              )}
              {onSuite && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onSuite}
                  title="Ajouter un ou plusieurs RDV sur la même carte, sans toucher à celui-ci"
                >
                  <CalendarPlus aria-hidden="true" />
                  Programmer une suite
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {confirmation && (
        <div className="border-t border-secondary-100 px-4 py-3">
          {confirmation}
        </div>
      )}

      {avecImprevu && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-secondary-100 bg-secondary-50 px-4 py-2">
          <span className="text-sm text-secondary-700">Un imprévu ?</span>
          <div className="flex flex-wrap items-center gap-1">
            {onDecaler && (
              <Button type="button" variant="ghost" size="sm" className="mdh-tactile" onClick={onDecaler}>
                <CalendarClock aria-hidden="true" />
                Décaler le RDV…
              </Button>
            )}
            {onAnnuler && (
              <Button type="button" variant="ghost" size="sm" className="mdh-tactile" onClick={onAnnuler}>
                <Ban aria-hidden="true" />
                Annuler le RDV…
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export default SectionEvenement;
