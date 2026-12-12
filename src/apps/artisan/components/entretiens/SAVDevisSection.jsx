/**
 * SAVDevisSection.jsx - Majord'home Artisan
 * ============================================================================
 * Section devis dans la modale SAV.
 * En tête (children) : les devis créés depuis la fiche et fléchés vers la carte (SAVLinkedQuotes).
 * Montant + statut notés à la main : seulement pour un devis fait hors de l'outil (`manuel`).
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
  devisAmount,
  devisStatus,
  onAmountChange,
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
      <div className="space-y-2">
      <p className="text-xs text-secondary-500">Devis fait hors de l&apos;outil : notez ici son montant et où il en est.</p>
      <div className="flex items-center gap-3">
        {/* Montant (devis fait hors de l'outil) */}
        <div className="flex-1">
          <label className="block text-xs text-secondary-500 mb-1">Montant HT</label>
          <div className="relative">
            <input
              type="number"
              value={devisAmount || ''}
              onChange={(e) => onAmountChange?.(e.target.value ? Number(e.target.value) : null)}
              disabled={disabled}
              placeholder="0.00"
              min="0"
              step="0.01"
              className="w-full px-3 py-2 pr-8 border border-secondary-300 rounded-lg text-sm tabular-nums focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none disabled:opacity-50 disabled:bg-secondary-50"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-secondary-400">€</span>
          </div>
        </div>

        {/* Statut noté à la main : rien n'est envoyé au client */}
        <div className="flex-1">
          <span className="block text-xs text-secondary-500 mb-1">Marquer comme</span>
          <div className="flex flex-wrap gap-1.5">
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
        </div>
      </div>
      </div>
      )}
    </div>
  );
}

export default SAVDevisSection;
