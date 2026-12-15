/**
 * FenetreQualification.jsx
 * ============================================================================
 * Petite fenêtre de qualification : elle s'ouvre après un geste (carte glissée,
 * appel passé), demande une ou deux valeurs et se valide. Coquille commune de
 * QuoteModal, AcceptQuoteModal et CallModal : en-tête, pied, Échap et
 * focus (CalqueModal). Les champs sont passés en enfants.
 * ============================================================================
 */

import { useId } from 'react';
import { X, Euro } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CalqueModal } from '@/components/ui/calque-modal';
import { DateInput } from '@/components/ui/date-input';

const TONS = {
  orange: 'bg-orange-100 text-orange-600',
  blue: 'bg-blue-100 text-blue-600',
  amber: 'bg-amber-100 text-amber-600',
  purple: 'bg-purple-100 text-purple-600',
};

/**
 * @param {object} props
 * @param {React.ElementType} props.icon
 * @param {'orange'|'blue'|'amber'|'purple'} props.ton - couleur de la pastille d'icône
 * @param {string} props.titre
 * @param {string} [props.sousTitre]
 * @param {string} props.libelleValider
 * @param {boolean} [props.loading]
 * @param {boolean} [props.disabled]
 * @param {() => void} props.onClose
 * @param {() => void} props.onValider
 * @param {React.ReactNode} props.children
 */
export function FenetreQualification({ icon: Icon, ton, titre, sousTitre, libelleValider, loading = false, disabled = false, onClose, onValider, children }) {
  const titreId = useId();
  return (
    <CalqueModal onClose={onClose} titreId={titreId} z="z-[60]">
      <div className="w-full max-w-sm bg-white rounded-xl shadow-2xl animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div className="flex items-center gap-2">
            <div className={`h-8 w-8 rounded-lg flex items-center justify-center ${TONS[ton]}`}>
              <Icon className="h-4 w-4" />
            </div>
            <div>
              <h3 id={titreId} className="text-base font-semibold text-secondary-900">{titre}</h3>
              {sousTitre && <p className="text-xs text-secondary-500">{sousTitre}</p>}
            </div>
          </div>
          <button
            type="button"
            aria-label="Fermer"
            onClick={onClose}
            className="p-1.5 text-secondary-400 hover:text-secondary-600 rounded-lg hover:bg-secondary-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">{children}</div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t bg-secondary-50 rounded-b-xl">
          <Button variant="ghost" size="sm" onClick={onClose} className="min-h-[36px]">Annuler</Button>
          <Button size="sm" onClick={onValider} disabled={disabled || loading} className="min-h-[36px]">
            {loading ? 'Enregistrement...' : libelleValider}
          </Button>
        </div>
      </div>
    </CalqueModal>
  );
}

const LIBELLE = 'block text-sm font-medium text-secondary-700 mb-1.5';

/** Date au calendrier de l'application, avec son libellé. */
export function ChampDate({ libelle, value, onChange, autoFocus }) {
  return (
    <div>
      <label className={LIBELLE}>{libelle}</label>
      <DateInput libelle={libelle} value={value} onChange={onChange} autoFocus={autoFocus} />
    </div>
  );
}

/** Montant HT en euros. */
export function ChampMontantHT({ value, onChange, placeholder, autoFocus }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={LIBELLE}>Montant du devis HT</label>
      <div className="relative">
        <Euro className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400" />
        <input
          id={id}
          type="number"
          min="0"
          step="0.01"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          className="w-full pl-9 pr-3 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-colors"
        />
      </div>
    </div>
  );
}
