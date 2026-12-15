/**
 * FicheTechniqueFormSections.jsx - Majord'home Artisan
 * ============================================================================
 * 5 sections du formulaire Fiche Technique Terrain.
 * Pattern identique à LeadFormSections.jsx — composants contrôlés.
 *
 * - SectionContexte : champs read-only pré-remplis depuis le lead
 * - SectionBatiment : collapsible, tous optionnels
 * - SectionReleveTechnique : installation existante + contraintes terrain
 * - SectionPhotos : 5 zones PhotoDropZone par catégorie
 * - SectionSynthese : textareas + checkboxes next steps
 * ============================================================================
 */

import { FormField, TextArea, SectionTitle } from '@/apps/artisan/components/FormFields';
import { PhotoDropZone } from './PhotoDropZone';
import { PHOTO_CATEGORIES, NEXT_STEPS } from './FicheTechniqueConfig';
import { AutoSaveField, CheckboxField } from './FicheTechniqueChamps';

// ============================================================================
// SECTION 1 — CONTEXTE (READ-ONLY)
// ============================================================================

export function SectionContexte({ lead, form }) {
  // Nom complet : Prénom NOM
  const clientName = [lead?.first_name, lead?.last_name].filter(Boolean).join(' ') || '—';

  // Adresse complète : rue, complément, CP ville
  const addressParts = [];
  if (lead?.address) addressParts.push(lead.address);
  if (lead?.address_complement) addressParts.push(lead.address_complement);
  const cpVille = [lead?.postal_code, lead?.city].filter(Boolean).join(' ');
  if (cpVille) addressParts.push(cpVille);
  const fullAddress = addressParts.join(', ') || '—';

  return (
    <>
      <SectionTitle>Contexte de la visite</SectionTitle>

      <div className="grid grid-cols-2 gap-3">
        <FormField label="Client">
          <div className="px-3 py-2 bg-secondary-50 border border-secondary-200 rounded-lg text-sm text-secondary-700">
            {clientName}
          </div>
        </FormField>

        <FormField label="Commercial assigné">
          <div className="px-3 py-2 bg-secondary-50 border border-secondary-200 rounded-lg text-sm text-secondary-700">
            {form.commercial_name || '—'}
          </div>
        </FormField>

        <FormField label="Date de visite">
          <div className="px-3 py-2 bg-secondary-50 border border-secondary-200 rounded-lg text-sm text-secondary-700">
            {form.visit_date
              ? new Date(form.visit_date).toLocaleDateString('fr-FR')
              : '—'}
          </div>
        </FormField>

        <FormField label="Type de projet">
          <div className="px-3 py-2 bg-secondary-50 border border-secondary-200 rounded-lg text-sm text-secondary-700">
            {form.project_type || lead?.equipment_type_label || '—'}
          </div>
        </FormField>
      </div>

      {/* Adresse */}
      <div className="mt-3">
        <FormField label="Adresse du chantier">
          <div className="px-3 py-2 bg-secondary-50 border border-secondary-200 rounded-lg text-sm text-secondary-700">
            {fullAddress}
          </div>
        </FormField>
      </div>
    </>
  );
}

// ============================================================================
// SECTION 4 — PHOTOS
// ============================================================================

export function SectionPhotos({
  photosByCategory,
  onUploadPhotos,
  onDeletePhoto,
  disabled,
}) {
  return (
    <>
      <SectionTitle>Photos & documents</SectionTitle>

      <div className="space-y-4">
        {PHOTO_CATEGORIES.map((cat) => (
          <PhotoDropZone
            key={cat.value}
            category={cat.value}
            label={cat.label}
            photos={photosByCategory[cat.value] || []}
            onUpload={(files) => onUploadPhotos(files, cat.value)}
            onDelete={(photoId, storagePath) => onDeletePhoto(photoId, storagePath)}
            disabled={disabled}
            maxFiles={cat.value === 'other' ? 10 : 5}
          />
        ))}
      </div>
    </>
  );
}

// ============================================================================
// SECTION 5 — SYNTHÈSE & RECOMMANDATION
// ============================================================================

export function SectionSynthese({ form, setField, onAutoSave, disabled }) {
  return (
    <>
      <SectionTitle>Synthèse & recommandation</SectionTitle>

      <div className="space-y-3">
        <AutoSaveField label="Points clés du relevé" field="key_points" value={form.key_points} onAutoSave={onAutoSave} disabled={disabled}>
          <TextArea
            value={form.key_points}
            onChange={(v) => setField('key_points', v)}
            placeholder="Résumé des points importants relevés sur le terrain..."
            rows={4}
            disabled={disabled}
          />
        </AutoSaveField>

        <AutoSaveField label="Préconisation produit" field="product_recommendation" value={form.product_recommendation} onAutoSave={onAutoSave} disabled={disabled}>
          <TextArea
            value={form.product_recommendation}
            onChange={(v) => setField('product_recommendation', v)}
            placeholder="Recommandation technique : modèle, puissance, configuration..."
            rows={4}
            disabled={disabled}
          />
        </AutoSaveField>

        {/* Suites à donner */}
        <div className="mt-4">
          <label className="block text-sm font-medium text-secondary-700 mb-2">
            Suites à donner
          </label>
          <div className="space-y-2">
            {NEXT_STEPS.map((step) => (
              <CheckboxField
                key={step.key}
                label={step.label}
                checked={form[step.key]}
                onChange={(checked) => {
                  setField(step.key, checked);
                  if (onAutoSave && !disabled) {
                    onAutoSave(step.key, checked);
                  }
                }}
                disabled={disabled}
              />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
