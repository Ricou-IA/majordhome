/**
 * EventFormSections.jsx
 * ============================================================================
 * Sections JSX du formulaire RDV, extraites de EventModal.jsx
 * - SectionType : type de RDV, objet, contexte, statut
 * - SectionClient : recherche unifiée, bannières client/lead, champs manuels
 * - SectionCommercial : commercial assigné
 * - SectionNotes : description + notes internes
 * - SectionObjetAutre : teneur d'un RDV « Autre » (création)
 * ============================================================================
 */

import { User, Tag, FileText, Wrench, MoveHorizontal, AlertTriangle } from 'lucide-react';
import { FormField, TextInput, SelectInput, TextArea } from '@/apps/artisan/components/FormFields';
import { InfoTip } from '@components/ui/info-tip';
import { APPOINTMENT_TYPES, COMMERCIAL_TYPES, TECHNICIAN_TYPES } from '@services/appointments.service';
import { TechnicianSelect } from './TechnicianSelect';
import { SouplesseSelect } from '@/apps/artisan/components/shared/SouplesseSelect';

// ============================================================================
// SECTION TYPE
// ============================================================================

export const SectionType = ({
  formData,
  updateField,
  errors,
  isEdit,
  isCancelled,
  availableTypes = APPOINTMENT_TYPES,
  typeLocked = false,
  hideSubject = false,
  allowTypeChange = false,
  retypeHint = null,
}) => (
  <div>
    <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
      <Tag className="w-4 h-4 text-secondary-500" />
      Type de RDV
      <span className="text-red-500 -ml-1">*</span>
    </h3>
    {/* Sans libellé de champ : le titre le porte, et le sélecteur s'aligne sur la recherche client */}
    <div>
      <SelectInput
        className="h-[38px]"
        value={formData.appointment_type}
        onChange={(v) => updateField('appointment_type', v)}
        options={availableTypes}
        placeholder={formData.appointment_type ? undefined : 'Choisir le type…'}
        disabled={(isEdit && !allowTypeChange) || isCancelled || typeLocked}
      />
      {errors.appointment_type && (
        <p className="mt-1 text-sm text-red-600">{errors.appointment_type}</p>
      )}
    </div>
    {retypeHint && (
      <p className="mt-1.5 text-xs text-secondary-400">{retypeHint}</p>
    )}
    {/* Objet masqué dans le flux assistant (création VT/entretien/SAV/install) :
        généré automatiquement (type + client) pour aller droit au but. */}
    {!hideSubject && (
      <div className="mt-4">
        <FormField label="Objet">
          <TextInput
            value={formData.subject}
            onChange={(v) => updateField('subject', v)}
            placeholder="Ex: Installation PAC, Entretien annuel..."
            disabled={isCancelled}
          />
        </FormField>
      </div>
    )}
  </div>
);

// ============================================================================
// SECTION COMMERCIAL
// ============================================================================

/**
 * SectionAssignee — Assignation dynamique selon le type de RDV (édition classique).
 * Tous les IDs sont des team_members.id (table pivot planning).
 * - COMMERCIAL_TYPES → 1 commercial (role commercial/admin), porté par
 *   `assigned_commercial_id` — jamais par `technicianIds` (vidé à la sélection :
 *   l'ancien sélecteur y rangeait le commercial en « technicien », lien fantôme).
 *   `commercialMemberId` = la personne enregistrée résolue par EventModal
 *   (l'id stocké peut venir du pipeline, cf. resolveCommercialMemberId).
 * - TECHNICIAN_TYPES → techniciens (multi) via `technicianIds`
 * - other → tous les team_members actifs (multi) via `technicianIds`
 */
export const SectionAssignee = ({ formData, updateField, allTeamMembers, commercialMemberId = null, errors = {} }) => {
  const type = formData.appointment_type;
  const isCommercialType = COMMERCIAL_TYPES.includes(type);
  const isTechnicianType = TECHNICIAN_TYPES.includes(type);

  let selectMembers, label, icon, placeholder;

  if (isCommercialType) {
    selectMembers = (allTeamMembers || []).filter(m => ['commercial', 'admin'].includes(m.role));
    label = 'Commercial assigné';
    icon = <User className="w-4 h-4 text-secondary-500" />;
    placeholder = 'Sélectionner un commercial...';
  } else if (isTechnicianType) {
    selectMembers = (allTeamMembers || []).filter(m => m.role === 'technician');
    label = 'Technicien assigné';
    icon = <Wrench className="w-4 h-4 text-secondary-500" />;
    placeholder = 'Sélectionner un technicien...';
  } else {
    selectMembers = allTeamMembers || [];
    label = 'Personne(s) assignée(s)';
    icon = <User className="w-4 h-4 text-secondary-500" />;
    placeholder = 'Sélectionner des personnes...';
  }

  const error = isCommercialType ? errors.assigned_commercial_id : errors.technicianIds;

  return (
    <div>
      <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
        {icon}
        {label}
      </h3>
      {isCommercialType ? (
        <SelectInput
          value={commercialMemberId || ''}
          onChange={(id) => {
            updateField('assigned_commercial_id', id || '');
            updateField('technicianIds', []);
          }}
          options={selectMembers.map((m) => ({ value: m.id, label: m.display_name }))}
          placeholder={placeholder}
        />
      ) : (
        <TechnicianSelect
          selectedIds={formData.technicianIds || []}
          onChange={(ids) => updateField('technicianIds', ids)}
          members={selectMembers}
          placeholder={placeholder}
        />
      )}
      {error && (
        <p className="mt-1 text-sm text-red-600 flex items-center gap-1">
          <AlertTriangle className="w-3.5 h-3.5" />
          {error}
        </p>
      )}
    </div>
  );
};

// ============================================================================
// SECTION NOTES
// ============================================================================

/**
 * Souplesse du RDV (spec 2026-09-12) : jusqu'où son heure peut glisser pour la
 * tournée. « Figé » = le client exige cette heure (hour_confirmed_at posé au
 * save). Même sélecteur que la prise de RDV — un seul composant.
 */
export const SectionSouplesse = ({ formData, updateField, isCancelled, souplesseDefaut = 30 }) => (
  <div>
    <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
      <MoveHorizontal className="w-4 h-4 text-secondary-500" />
      Souplesse du rendez-vous
    </h3>
    <SouplesseSelect
      value={formData.time_flex_minutes ?? null}
      onChange={(v) => updateField('time_flex_minutes', v)}
      defaut={souplesseDefaut}
      disabled={isCancelled}
      compact
    />
  </div>
);

/**
 * Teneur d'un RDV « Autre » à sa création (Eric 2026-12-04) : obligatoire, sinon le RDV
 * n'est qu'un « Rendez-vous » muet au planning. Rangée dans `description` ; la première
 * ligne en fait l'objet (`objetRdvAutre`).
 */
export const SectionObjetAutre = ({ valeur, onChange, error = null }) => (
  <div>
    <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
      <FileText className="w-4 h-4 text-secondary-500" />
      Objet du RDV
      <span className="text-red-500 -ml-1">*</span>
    </h3>
    <TextArea
      value={valeur}
      onChange={onChange}
      placeholder="Ex. : réunion fournisseur, passage en agence, formation…"
      rows={3}
    />
    {error ? (
      <p className="mt-1 text-sm text-red-600">{error}</p>
    ) : (
      <p className="mt-1 text-xs text-secondary-500">La première ligne s’affiche au planning.</p>
    )}
  </div>
);

export const SectionNotes = ({ formData, updateField, isCancelled }) => (
  <div>
    <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
      <FileText className="w-4 h-4 text-secondary-500" />
      Notes
    </h3>
    <div className="space-y-4">
      <FormField label="Description / Instructions">
        <TextArea
          value={formData.description}
          onChange={(v) => updateField('description', v)}
          placeholder="Description du rendez-vous, instructions pour le technicien..."
          rows={3}
          disabled={isCancelled}
        />
      </FormField>
      <FormField label={<span className="inline-flex items-center gap-1">Note interne <InfoTip>Non visible par le client.</InfoTip></span>}>
        <TextArea
          value={formData.internal_notes}
          onChange={(v) => updateField('internal_notes', v)}
          placeholder="Pour l’équipe…"
          rows={2}
          disabled={isCancelled}
        />
      </FormField>
    </div>
  </div>
);
