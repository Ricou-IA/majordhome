/**
 * StepControles.jsx - Étape 2 du wizard certificat
 * ============================================================================
 * Contrôles de sécurité : points avec conformité 3 états, et mesures (pression, vase).
 * ============================================================================
 */

import { SectionTitle } from '@apps/artisan/components/FormFields';
import { ConformiteRow } from '../ConformiteRow';
import { CONTROLES_SECURITE_ITEMS } from '../constants';

/** Mesure relevée (bar). Un ancien certificat peut porter un texte dans cette case : champ vide. */
function LigneMesure({ label, numericLabel, value, onChange }) {
  return (
    <div className="border border-secondary-200 rounded-lg p-3">
      <label className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium text-secondary-800">{label}</span>
        <span className="flex items-center gap-2 text-xs text-secondary-500">
          {numericLabel}
          <input
            type="number"
            step="0.1"
            value={typeof value === 'number' ? value : ''}
            onChange={(e) => onChange(e.target.value ? parseFloat(e.target.value) : null)}
            className="w-24 min-h-[40px] px-2 py-1 border border-secondary-300 rounded-lg text-sm text-secondary-900 bg-white"
            placeholder="—"
          />
        </span>
      </label>
    </div>
  );
}

export function StepControles({ formData, onChange }) {
  const controles = formData.donnees_entretien?.controles_securite || {};

  const handleChange = (key, value) => {
    const updated = {
      ...formData.donnees_entretien,
      controles_securite: {
        ...controles,
        [key]: value,
      },
    };
    onChange('donnees_entretien', updated);
  };

  const handleObservation = (key, obs) => {
    const updated = {
      ...formData.donnees_entretien,
      controles_securite: {
        ...controles,
        [`${key}_observation`]: obs,
      },
    };
    onChange('donnees_entretien', updated);
  };

  return (
    <div className="space-y-4">
      <SectionTitle>Contrôles de sécurité</SectionTitle>
      <p className="text-sm text-secondary-500">
        Vérifiez chaque point et indiquez le résultat.
      </p>

      <div className="space-y-2">
        {CONTROLES_SECURITE_ITEMS.map(item => {
          // Une mesure n'a pas de boutons : ils écriraient dans la case du nombre et l'effaceraient.
          if (item.hasNumericField) {
            return (
              <LigneMesure
                key={item.key}
                label={item.label}
                numericLabel={item.numericLabel}
                value={controles[item.key]}
                onChange={(val) => handleChange(item.key, val)}
              />
            );
          }

          return (
            <ConformiteRow
              key={item.key}
              label={item.label}
              value={controles[item.key] || ''}
              onChange={(val) => handleChange(item.key, val)}
              observation={controles[`${item.key}_observation`] || ''}
              onObservationChange={(obs) => handleObservation(item.key, obs)}
            />
          );
        })}
      </div>
    </div>
  );
}
