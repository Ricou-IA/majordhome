/**
 * LeadKanbanFilters.jsx — filtres du kanban : mois, commercial, source.
 */

import { useState } from 'react';
import { CalendarDays, ChevronDown, CheckCircle2, UserCircle, Tag } from 'lucide-react';

// ============================================================================
// HELPERS
// ============================================================================

function getMonthOptions() {
  const options = [{ value: '', label: 'Tous les mois' }];
  const now = new Date();
  const start = new Date(2026, 0, 1); // Janvier 2026
  const current = new Date(now.getFullYear(), now.getMonth(), 1);
  for (let d = current; d >= start; d = new Date(d.getFullYear(), d.getMonth() - 1, 1)) {
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    options.push({ value, label: label.charAt(0).toUpperCase() + label.slice(1) });
  }
  return options;
}

const MONTH_OPTIONS = getMonthOptions();

/**
 * Dropdown filtre mois compact pour le kanban
 */
export function MonthFilterDropdown({ value, onChange }) {
  const [isOpen, setIsOpen] = useState(false);
  const selectedOption = MONTH_OPTIONS.find((opt) => opt.value === value);
  const hasValue = value !== '';

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`
          inline-flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors min-h-[40px]
          ${hasValue
            ? 'bg-blue-50 border-blue-200 text-blue-700'
            : 'bg-white border-secondary-300 text-secondary-700 hover:bg-secondary-50'
          }
        `}
      >
        <CalendarDays className="w-4 h-4" />
        <span className="text-sm font-medium truncate max-w-[140px]">
          {selectedOption?.label || 'Mois'}
        </span>
        <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
          <div className="absolute left-0 top-full mt-1 w-52 bg-white border border-secondary-200 rounded-lg shadow-lg z-20 py-1 max-h-64 overflow-y-auto">
            {MONTH_OPTIONS.map((option) => (
              <button
                key={option.value ?? 'null'}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
                className={`
                  w-full flex items-center justify-between px-3 py-2 text-sm text-left transition-colors
                  ${option.value === value
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-secondary-700 hover:bg-secondary-50'
                  }
                `}
              >
                <span>{option.label}</span>
                {option.value === value && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// FILTRE COMMERCIAL
// ============================================================================

export function CommercialFilterDropdown({ value, onChange, commercials }) {
  const [isOpen, setIsOpen] = useState(false);
  const selected = commercials.find((c) => c.id === value);
  const hasValue = !!value;

  const options = [
    { value: '', label: 'Tous les commerciaux' },
    ...commercials.map((c) => ({ value: c.id, label: c.full_name })),
  ];

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`
          inline-flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors min-h-[40px]
          ${hasValue
            ? 'bg-blue-50 border-blue-200 text-blue-700'
            : 'bg-white border-secondary-300 text-secondary-700 hover:bg-secondary-50'
          }
        `}
      >
        <UserCircle className="w-4 h-4" />
        <span className="text-sm font-medium truncate max-w-[140px]">
          {selected?.full_name || 'Commercial'}
        </span>
        <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
          <div className="absolute left-0 top-full mt-1 w-56 bg-white border border-secondary-200 rounded-lg shadow-lg z-20 py-1 max-h-64 overflow-y-auto">
            {options.map((option) => (
              <button
                key={option.value ?? 'all'}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
                className={`
                  w-full flex items-center justify-between px-3 py-2 text-sm text-left transition-colors
                  ${option.value === value
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-secondary-700 hover:bg-secondary-50'
                  }
                `}
              >
                <span>{option.label}</span>
                {option.value === value && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// FILTRE SOURCE
// ============================================================================

export function SourceFilterDropdown({ value, onChange, sources }) {
  const [isOpen, setIsOpen] = useState(false);
  const selected = sources.find((s) => s.id === value);
  const hasValue = !!value;

  const options = [
    { value: '', label: 'Toutes les sources', color: null },
    ...sources.map((s) => ({ value: s.id, label: s.name, color: s.color })),
  ];

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`
          inline-flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors min-h-[40px]
          ${hasValue
            ? 'bg-blue-50 border-blue-200 text-blue-700'
            : 'bg-white border-secondary-300 text-secondary-700 hover:bg-secondary-50'
          }
        `}
      >
        {selected?.color ? (
          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: selected.color }} />
        ) : (
          <Tag className="w-4 h-4" />
        )}
        <span className="text-sm font-medium truncate max-w-[140px]">
          {selected?.name || 'Source'}
        </span>
        <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
          <div className="absolute left-0 top-full mt-1 w-56 bg-white border border-secondary-200 rounded-lg shadow-lg z-20 py-1 max-h-64 overflow-y-auto">
            {options.map((option) => (
              <button
                key={option.value ?? 'all'}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
                className={`
                  w-full flex items-center justify-between px-3 py-2 text-sm text-left transition-colors
                  ${option.value === value
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-secondary-700 hover:bg-secondary-50'
                  }
                `}
              >
                <span className="flex items-center gap-2 truncate">
                  {option.color && (
                    <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: option.color }} />
                  )}
                  {option.label}
                </span>
                {option.value === value && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
