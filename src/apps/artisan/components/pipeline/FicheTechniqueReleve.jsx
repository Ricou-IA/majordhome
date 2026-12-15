/**
 * FicheTechniqueReleve.jsx — bâtiment et relevé technique de la fiche.
 */

import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { TextInput, SelectInput, TextArea, SectionTitle } from '@/apps/artisan/components/FormFields';
import {
  BUILDING_TYPES, INSULATION_TYPES, GLAZING_TYPES, DPE_RATINGS,
  ENERGY_TYPES, EQUIPMENT_CONDITIONS, ECS_TYPES, AC_TYPES, OUTDOOR_ACCESS,
} from './FicheTechniqueConfig';
import { AutoSaveField } from './FicheTechniqueChamps';

// ============================================================================
// SECTION 2 — BÂTIMENT (COLLAPSIBLE, OPTIONNELLE)
// ============================================================================

export function SectionBatiment({ form, setField, onAutoSave, disabled }) {
  const [isOpen, setIsOpen] = useState(false);

  // Vérifie si au moins un champ bâtiment est rempli
  const hasData = form.building_type || form.building_surface || form.building_year
    || form.building_levels || form.building_rooms || form.insulation_type
    || form.glazing_type || form.dpe_rating;

  return (
    <div>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 w-full text-left mt-6 mb-3"
      >
        {isOpen ? (
          <ChevronDown className="h-4 w-4 text-secondary-400" />
        ) : (
          <ChevronRight className="h-4 w-4 text-secondary-400" />
        )}
        <h3 className="text-sm font-semibold text-secondary-500 uppercase tracking-wider">
          Description du bâtiment
        </h3>
        {!isOpen && hasData && (
          <span className="text-xs text-emerald-600 font-normal normal-case">
            (renseigné)
          </span>
        )}
        <span className="text-xs text-secondary-400 font-normal normal-case ml-auto">
          optionnel
        </span>
      </button>

      {isOpen && (
        <div className="space-y-3 pl-6">
          <div className="grid grid-cols-2 gap-3">
            <AutoSaveField label="Type de bâtiment" field="building_type" value={form.building_type} onAutoSave={onAutoSave} disabled={disabled}>
              <SelectInput
                value={form.building_type}
                onChange={(v) => setField('building_type', v)}
                options={BUILDING_TYPES}
                placeholder="Sélectionner..."
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="Surface (m²)" field="building_surface" value={form.building_surface} onAutoSave={onAutoSave} disabled={disabled}>
              <TextInput
                type="number"
                value={form.building_surface}
                onChange={(v) => setField('building_surface', v)}
                placeholder="Ex: 120"
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="Année construction" field="building_year" value={form.building_year} onAutoSave={onAutoSave} disabled={disabled}>
              <TextInput
                type="number"
                value={form.building_year}
                onChange={(v) => setField('building_year', v)}
                placeholder="Ex: 1985"
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="Niveaux" field="building_levels" value={form.building_levels} onAutoSave={onAutoSave} disabled={disabled}>
              <TextInput
                type="number"
                value={form.building_levels}
                onChange={(v) => setField('building_levels', v)}
                placeholder="Ex: 2"
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="Pièces" field="building_rooms" value={form.building_rooms} onAutoSave={onAutoSave} disabled={disabled}>
              <TextInput
                type="number"
                value={form.building_rooms}
                onChange={(v) => setField('building_rooms', v)}
                placeholder="Ex: 6"
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="Isolation" field="insulation_type" value={form.insulation_type} onAutoSave={onAutoSave} disabled={disabled}>
              <SelectInput
                value={form.insulation_type}
                onChange={(v) => setField('insulation_type', v)}
                options={INSULATION_TYPES}
                placeholder="Sélectionner..."
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="Vitrage" field="glazing_type" value={form.glazing_type} onAutoSave={onAutoSave} disabled={disabled}>
              <SelectInput
                value={form.glazing_type}
                onChange={(v) => setField('glazing_type', v)}
                options={GLAZING_TYPES}
                placeholder="Sélectionner..."
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="DPE" field="dpe_rating" value={form.dpe_rating} onAutoSave={onAutoSave} disabled={disabled}>
              <SelectInput
                value={form.dpe_rating}
                onChange={(v) => setField('dpe_rating', v)}
                options={DPE_RATINGS}
                placeholder="Sélectionner..."
                disabled={disabled}
              />
            </AutoSaveField>

            <AutoSaveField label="N° DPE (ADEME)" field="dpe_number" value={form.dpe_number} onAutoSave={onAutoSave} disabled={disabled}>
              <TextInput
                value={form.dpe_number}
                onChange={(v) => setField('dpe_number', v)}
                placeholder="Ex: 2281E0123456N"
                disabled={disabled}
              />
            </AutoSaveField>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SECTION 3 — RELEVÉ TECHNIQUE
// ============================================================================

export function SectionReleveTechnique({ form, setField, onAutoSave, disabled }) {
  return (
    <>
      {/* Sous-section : Installation existante */}
      <SectionTitle>Installation existante</SectionTitle>

      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <AutoSaveField label="Énergie existante" field="existing_energy" value={form.existing_energy} onAutoSave={onAutoSave} disabled={disabled}>
            <SelectInput
              value={form.existing_energy}
              onChange={(v) => setField('existing_energy', v)}
              options={ENERGY_TYPES}
              placeholder="Sélectionner..."
              disabled={disabled}
            />
          </AutoSaveField>

          <AutoSaveField label="Type d'équipement" field="existing_equipment_type" value={form.existing_equipment_type} onAutoSave={onAutoSave} disabled={disabled}>
            <TextInput
              value={form.existing_equipment_type}
              onChange={(v) => setField('existing_equipment_type', v)}
              placeholder="Ex: Chaudière murale"
              disabled={disabled}
            />
          </AutoSaveField>

          <AutoSaveField label="Marque / Modèle" field="existing_brand_model" value={form.existing_brand_model} onAutoSave={onAutoSave} disabled={disabled}>
            <TextInput
              value={form.existing_brand_model}
              onChange={(v) => setField('existing_brand_model', v)}
              placeholder="Ex: Saunier Duval"
              disabled={disabled}
            />
          </AutoSaveField>

          <AutoSaveField label="Année installation" field="existing_year" value={form.existing_year} onAutoSave={onAutoSave} disabled={disabled}>
            <TextInput
              type="number"
              value={form.existing_year}
              onChange={(v) => setField('existing_year', v)}
              placeholder="Ex: 2005"
              disabled={disabled}
            />
          </AutoSaveField>

          <AutoSaveField label="État" field="existing_condition" value={form.existing_condition} onAutoSave={onAutoSave} disabled={disabled}>
            <SelectInput
              value={form.existing_condition}
              onChange={(v) => setField('existing_condition', v)}
              options={EQUIPMENT_CONDITIONS}
              placeholder="Sélectionner..."
              disabled={disabled}
            />
          </AutoSaveField>

          <AutoSaveField label="Production ECS" field="existing_ecs" value={form.existing_ecs} onAutoSave={onAutoSave} disabled={disabled}>
            <SelectInput
              value={form.existing_ecs}
              onChange={(v) => setField('existing_ecs', v)}
              options={ECS_TYPES}
              placeholder="Sélectionner..."
              disabled={disabled}
            />
          </AutoSaveField>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <AutoSaveField label="Climatisation existante" field="existing_ac" value={form.existing_ac} onAutoSave={onAutoSave} disabled={disabled}>
            <SelectInput
              value={form.existing_ac === true ? 'true' : form.existing_ac === false ? 'false' : ''}
              onChange={(v) => setField('existing_ac', v === 'true' ? true : v === 'false' ? false : null)}
              disabled={disabled}
              placeholder="Sélectionner..."
              options={[
                { value: 'true', label: 'Oui' },
                { value: 'false', label: 'Non' },
              ]}
            />
          </AutoSaveField>

          {form.existing_ac === true && (
            <AutoSaveField label="Type de climatisation" field="existing_ac_type" value={form.existing_ac_type} onAutoSave={onAutoSave} disabled={disabled}>
              <SelectInput
                value={form.existing_ac_type}
                onChange={(v) => setField('existing_ac_type', v)}
                options={AC_TYPES}
                placeholder="Sélectionner..."
                disabled={disabled}
              />
            </AutoSaveField>
          )}
        </div>

        <AutoSaveField label="Observations" field="existing_observations" value={form.existing_observations} onAutoSave={onAutoSave} disabled={disabled}>
          <TextArea
            value={form.existing_observations}
            onChange={(v) => setField('existing_observations', v)}
            placeholder="État général, bruits, fuites, radiateurs..."
            rows={3}
            disabled={disabled}
          />
        </AutoSaveField>
      </div>

      {/* Sous-section : Contraintes terrain */}
      <SectionTitle>Contraintes terrain</SectionTitle>

      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <AutoSaveField label="Accès extérieur" field="outdoor_access" value={form.outdoor_access} onAutoSave={onAutoSave} disabled={disabled}>
            <SelectInput
              value={form.outdoor_access}
              onChange={(v) => setField('outdoor_access', v)}
              options={OUTDOOR_ACCESS}
              placeholder="Sélectionner..."
              disabled={disabled}
            />
          </AutoSaveField>

          {/* Tableau électrique */}
          <AutoSaveField label="Tableau électrique OK" field="electrical_panel_ok" value={form.electrical_panel_ok} onAutoSave={onAutoSave} disabled={disabled}>
            <SelectInput
              value={form.electrical_panel_ok === true ? 'true' : form.electrical_panel_ok === false ? 'false' : ''}
              onChange={(v) => setField('electrical_panel_ok', v === 'true' ? true : v === 'false' ? false : null)}
              disabled={disabled}
              placeholder="Sélectionner..."
              options={[
                { value: 'true', label: 'Oui — conforme' },
                { value: 'false', label: 'Non — à prévoir' },
              ]}
            />
          </AutoSaveField>
        </div>

        {form.electrical_panel_ok === false && (
          <AutoSaveField label="Notes tableau électrique" field="electrical_panel_notes" value={form.electrical_panel_notes} onAutoSave={onAutoSave} disabled={disabled}>
            <TextArea
              value={form.electrical_panel_notes}
              onChange={(v) => setField('electrical_panel_notes', v)}
              placeholder="Détails des travaux électriques nécessaires..."
              rows={2}
              disabled={disabled}
            />
          </AutoSaveField>
        )}

        <AutoSaveField label="Contraintes spécifiques" field="specific_constraints" value={form.specific_constraints} onAutoSave={onAutoSave} disabled={disabled}>
          <TextArea
            value={form.specific_constraints}
            onChange={(v) => setField('specific_constraints', v)}
            placeholder="Copropriété, servitude, PLU, accès difficile..."
            rows={2}
            disabled={disabled}
          />
        </AutoSaveField>
      </div>
    </>
  );
}
