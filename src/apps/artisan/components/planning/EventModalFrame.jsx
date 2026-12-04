/**
 * EventModalFrame.jsx — en-tête et pied de la modale RDV (présentation seule).
 */
import { useState } from 'react';
import { X, Save, Loader2, Trash2, CalendarDays, RotateCcw } from 'lucide-react';
import { MODAL_FOOTER_PHONE } from '@/lib/modalClasses';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { Tag } from '@/components/ui/tag';

/** En-tête : pastille de la couleur du type, titre, client du RDV en édition. */
export function EventModalHeader({ typeConfig, title, subtitle, onClose }) {
  return (
    <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-secondary-200 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
          style={{ backgroundColor: typeConfig.color + '20' }}
        >
          <CalendarDays className="w-5 h-5" style={{ color: typeConfig.color }} />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-secondary-900 truncate">{title}</h2>
          {subtitle && (
            <p className="text-sm text-secondary-500 truncate">{subtitle}</p>
          )}
        </div>
      </div>
      <button
        onClick={onClose}
        className="p-2 text-secondary-400 hover:text-secondary-600 hover:bg-secondary-100 rounded-lg transition-colors flex-shrink-0"
      >
        <X className="w-5 h-5" />
      </button>
    </div>
  );
}

/**
 * Bandeau d'état (édition), fixe sous le titre : type, confirmation, annulation et motif,
 * « J2/3 », pose provisoire — pastilles calculées par pastillesEtatRdv (src/lib/etatRdv.js).
 * RDV annulé : « Rétablir le RDV » (le créneau devenu occupé est dit avant).
 * @param {object} props
 * @param {string} props.typeLabel
 * @param {{ cle: string, texte: string, ton: string }[]} props.pastilles
 * @param {((o?: { force?: boolean }) => Promise<{ ok: boolean, conflits?: object[] }>)|null} [props.onRetablir]
 */
export function EventModalEtat({ typeLabel, pastilles, onRetablir = null }) {
  const [conflits, setConflits] = useState(null);
  const [enCours, setEnCours] = useState(false);
  const retablir = async (force = false) => {
    setEnCours(true);
    const r = await onRetablir({ force });
    setEnCours(false);
    setConflits(r?.conflits?.length ? r.conflits : null);
  };
  return (
    <div className="px-4 sm:px-6 py-2 border-b border-secondary-200 bg-white shrink-0 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {typeLabel && <Tag>{typeLabel}</Tag>}
        {pastilles.map((p) => (
          <StatusPill key={p.cle} tone={p.ton} className="h-auto min-h-6 whitespace-normal py-0.5">{p.texte}</StatusPill>
        ))}
        {onRetablir && (
          <Button type="button" variant="secondary" size="sm" className="ml-auto mdh-tactile" disabled={enCours} onClick={() => retablir(false)}>
            <RotateCcw aria-hidden="true" />
            Rétablir le RDV
          </Button>
        )}
      </div>
      {conflits && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-st-attente-bg px-3 py-2 text-sm text-st-attente">
          <span>
            Ce créneau est désormais occupé ({conflits.length} RDV
            {conflits[0]?.client_name ? `, dont ${conflits[0].client_name}` : ''}).
          </span>
          <Button type="button" variant="secondary" size="sm" disabled={enCours} onClick={() => retablir(true)}>
            Rétablir quand même
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Pied : « Supprimer le RDV » à gauche (édition au repos), Retour / Fermer, bouton principal.
 * Annuler ou décaler un RDV se fait dans la zone « Un imprévu ? » du bloc Événement (SectionEvenement), avec motif.
 * Bouton principal = assistant (créer / enregistrer le créneau / ajouter la suite)
 * ou chemin classique (Enregistrer / Créer le RDV).
 */
export function EventModalFooter({
  showDangerActions, onRequestDelete,
  inAssistantMode, onBack, onClose,
  isCancelled, usesAssistant, rescheduleMode, continuationMode,
  slotCount, assistantDisabled, batchSaving, onAssistantSubmit,
  isEdit, isSaving, onSave,
}) {
  return (
    /* Sous `sm`, quatre boutons ne tiennent pas sur 390 px : retour de ligne (sinon le panneau
       en overflow-hidden rogne le bouton principal), groupe principal gardé à droite. */
    <div className={`flex items-center justify-between max-sm:flex-wrap max-sm:gap-y-2 px-4 sm:px-6 py-4 border-t border-secondary-200 bg-secondary-50 shrink-0 ${MODAL_FOOTER_PHONE}`}>
      {/* Supprimer (édition au repos) : libellé visible, à gauche, jamais à côté de Fermer ou
          Enregistrer ; ouvre sa confirmation (EventConfirmations). */}
      <div className="flex items-center">
        {showDangerActions && (
          <Button type="button" variant="ghost" size="sm" className="text-st-alerte hover:bg-st-alerte-bg" onClick={onRequestDelete}>
            <Trash2 aria-hidden="true" />
            Supprimer le RDV
          </Button>
        )}
      </div>

      {/* Actions principales */}
      <div className="flex items-center gap-3 max-sm:ml-auto">
        {inAssistantMode ? (
          <button
            onClick={onBack}
            className="px-4 py-2 text-sm text-secondary-700 hover:bg-secondary-200 rounded-lg transition-colors"
          >
            Retour
          </button>
        ) : (
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-secondary-700 hover:bg-secondary-200 rounded-lg transition-colors"
          >
            Fermer
          </button>
        )}
        {!isCancelled && (
          usesAssistant ? (
            <button
              onClick={onAssistantSubmit}
              disabled={assistantDisabled}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {batchSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {rescheduleMode ? 'Enregistrement...' : (continuationMode ? 'Ajout...' : 'Création...')}
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  {rescheduleMode
                    ? 'Enregistrer le créneau'
                    : (continuationMode
                      ? (slotCount > 1 ? `Ajouter ${slotCount} RDV` : 'Ajouter la suite')
                      : 'Créer le RDV')}
                </>
              )}
            </button>
          ) : (
            <button
              onClick={onSave}
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Enregistrement...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  {isEdit ? 'Enregistrer' : 'Créer le RDV'}
                </>
              )}
            </button>
          )
        )}
      </div>
    </div>
  );
}
