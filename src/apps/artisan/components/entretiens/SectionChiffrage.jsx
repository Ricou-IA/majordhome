/**
 * SectionChiffrage.jsx - Majord'home Artisan
 * Une section repliable du bloc « Chiffrage » de la fiche SAV : numéro, titre, résumé d'une
 * ligne quand elle est repliée. Le contenu reste monté (saisie et mode atelier conservés).
 */

import { ChevronDown } from 'lucide-react';

export function SectionChiffrage({ id, numero, titre, resume = null, ouvert, onToggle, children }) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={ouvert}
        aria-controls={`chiffrage-${id}`}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-secondary-50 focus-visible:outline-none focus-visible:shadow-ring"
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-secondary-300 text-xs font-semibold text-secondary-700">
          {numero}
        </span>
        <span className="shrink-0 text-sm font-semibold text-secondary-900">{titre}</span>
        {!ouvert && resume && <span className="min-w-0 flex-1 truncate text-right text-xs text-secondary-600">{resume}</span>}
        {(ouvert || !resume) && <span className="flex-1" />}
        <ChevronDown className={`h-4 w-4 shrink-0 text-secondary-500 transition-transform ${ouvert ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      <div id={`chiffrage-${id}`} hidden={!ouvert} className="px-3 pb-3 pt-1">
        {children}
      </div>
    </div>
  );
}

export default SectionChiffrage;
