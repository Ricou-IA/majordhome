/**
 * FicheTechniqueChamps.jsx — champs enregistrés à la sortie.
 */

import { FormField } from '@/apps/artisan/components/FormFields';

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Wrapper champ avec auto-save on blur
 */
export function AutoSaveField({
  label,
  field,
  value,
  onAutoSave,
  disabled,
  required,
  children,
}) {
  const handleBlur = () => {
    if (onAutoSave && !disabled) {
      onAutoSave(field, value);
    }
  };

  return (
    <FormField label={label} required={required}>
      <div onBlur={handleBlur}>{children}</div>
    </FormField>
  );
}

/**
 * Checkbox simple pour les suites à donner / booleans
 */
export function CheckboxField({ label, checked, onChange, disabled }) {
  return (
    <label className="flex items-center gap-2 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked || false}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        className="h-4 w-4 rounded border-secondary-300 text-primary-600 focus:ring-primary-500 disabled:opacity-50"
      />
      <span className={`text-sm ${disabled ? 'text-secondary-400' : 'text-secondary-700'}`}>
        {label}
      </span>
    </label>
  );
}
