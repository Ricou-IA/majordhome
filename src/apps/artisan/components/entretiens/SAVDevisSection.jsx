/**
 * SAVDevisSection.jsx - Majord'home Artisan
 * ============================================================================
 * Section devis dans la modale SAV.
 * En tête (children) : les devis créés depuis la fiche et fléchés vers la carte (SAVLinkedQuotes).
 * Statut noté à la main : seulement pour un devis fait hors de l'outil (`manuel`). Le montant ne se
 * saisit plus (Eric 2026-12-12 : inutile) ; un montant déjà noté reste lu par la carte.
 * Dès qu'un devis est fléché sur la carte, son statut fait foi et rien ne se note ici
 * (recette 2026-12-12 : carte « Devis envoyé » avec un devis en brouillon).
 * Les callbacks de changement de statut déclenchent aussi les transitions
 * workflow dans le composant parent (EntretienSAVModal).
 *
 * @version 2.0.0 - Sprint 8 Entretien & SAV
 * ============================================================================
 */

import { FileText, Check } from 'lucide-react';
import { DEVIS_STATUSES } from '@services/sav.service';

// Un seul style pour le choix actif : c'est le mot (et la coche) qui dit le statut, pas la couleur.
const ACTIF = 'bg-secondary-800 text-white border-secondary-800';

export function SAVDevisSection({
  devisStatus,
  onStatusChange,
  disabled = false,
  manuel = true,
  sansTitre = false,
  children = null,
}) {
  return (
    <div className="space-y-3">
      {!sansTitre && (
        <h3 className="text-sm font-semibold text-secondary-500 uppercase tracking-wider flex items-center gap-2">
          <FileText className="w-4 h-4" />
          Devis
        </h3>
      )}

      {children}

      {manuel && (
        <div className="flex flex-wrap items-center gap-2" title="Devis fait hors de l'outil : où il en est. Rien n'est envoyé au client.">
          {DEVIS_STATUSES.map((s) => {
            const isActive = devisStatus === s.value;
            return (
              <button
                key={s.value}
                type="button"
                onClick={() => onStatusChange?.(isActive ? null : s.value)}
                disabled={disabled}
                aria-pressed={isActive}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-all disabled:opacity-50 ${
                  isActive ? ACTIF : 'bg-white text-secondary-600 border-secondary-200 hover:bg-secondary-50'
                }`}
              >
                {isActive && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                {s.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default SAVDevisSection;
