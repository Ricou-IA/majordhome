/**
 * SegmentInputs.jsx — champs de saisie des critères d'un segment.
 */

import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

// ============================================================================
// Sub-components
// ============================================================================

export function Section({ title, icon, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border rounded-lg bg-white">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-4 py-3 hover:bg-secondary-50 transition-colors"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-secondary-800">
          {icon}
          {title}
        </span>
        {open ? <ChevronDown className="w-4 h-4 text-secondary-400" /> : <ChevronRight className="w-4 h-4 text-secondary-400" />}
      </button>
      {open && <div className="px-4 pb-4 pt-1">{children}</div>}
    </div>
  );
}

export function RadioGroup({ label, options, value, onChange, disabled = false }) {
  return (
    <div>
      <label className="block text-sm font-medium text-secondary-700 mb-1">{label}</label>
      <div className="flex gap-3">
        {options.map((opt) => (
          <label key={opt.value} className={`inline-flex items-center gap-1.5 px-3 py-1.5 border rounded-lg cursor-pointer text-sm ${value === opt.value ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-secondary-300 hover:bg-secondary-50'} ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}>
            <input
              type="radio"
              checked={value === opt.value}
              onChange={() => !disabled && onChange(opt.value)}
              className="sr-only"
              disabled={disabled}
            />
            {opt.label}
          </label>
        ))}
      </div>
    </div>
  );
}

export function CheckboxList({ label, options, values, onChange }) {
  const toggle = (v) => {
    const set = new Set(values || []);
    if (set.has(v)) set.delete(v); else set.add(v);
    onChange(Array.from(set));
  };
  return (
    <div>
      {label && <label className="block text-sm font-medium text-secondary-700 mb-1">{label}</label>}
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => {
          const v = typeof opt === 'string' ? opt : opt.value;
          const l = typeof opt === 'string' ? opt : opt.label;
          const checked = (values || []).includes(v);
          return (
            <button
              key={v}
              type="button"
              onClick={() => toggle(v)}
              className={`px-2.5 py-1 rounded-full border text-xs transition-colors ${checked ? 'bg-primary-100 border-primary-400 text-primary-700' : 'bg-white border-secondary-300 text-secondary-700 hover:bg-secondary-50'}`}
            >
              {l}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function EquipmentTypePicker({ groupedTypes, values, onChange, audience }) {
  const entries = groupedTypes || [];
  if (entries.length === 0) return null;
  const toggle = (id) => {
    const next = new Set(values || []);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange(Array.from(next));
  };
  return (
    <div>
      <label className="block text-sm font-medium text-secondary-700 mb-1">Équipement concerné</label>
      <p className="text-xs text-secondary-500 mb-2">
        {audience === 'clients'
          ? 'Clients ayant cet équipement installé (via leurs contrats).'
          : 'Leads dont la demande porte sur cet équipement.'}
      </p>
      <div className="space-y-2">
        {entries.map((groupe) => (
          <div key={groupe.category?.id ?? 'sans-categorie'}>
            <p className="text-xs font-medium text-secondary-500 mb-1">
              {groupe.label}
            </p>
            <div className="flex flex-wrap gap-2">
              {groupe.types.map((t) => {
                const checked = (values || []).includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggle(t.id)}
                    className={`px-2.5 py-1 rounded-full border text-xs transition-colors ${checked ? 'bg-primary-100 border-primary-400 text-primary-700' : 'bg-white border-secondary-300 text-secondary-700 hover:bg-secondary-50'}`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function NumberInput({ label, value, onChange, placeholder }) {
  return (
    <div>
      {label && <label className="block text-xs font-medium text-secondary-600 mb-1">{label}</label>}
      <input
        type="number"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        placeholder={placeholder}
        className="w-full rounded-lg border border-secondary-300 px-3 py-1.5 text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
      />
    </div>
  );
}

export function TextInputRow({ label, value, onChange, placeholder }) {
  return (
    <div>
      {label && <label className="block text-xs font-medium text-secondary-600 mb-1">{label}</label>}
      <input
        type="text"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-secondary-300 px-3 py-1.5 text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
      />
    </div>
  );
}
