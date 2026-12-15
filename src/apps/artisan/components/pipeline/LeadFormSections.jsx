/**
 * LeadFormSections.jsx
 * ============================================================================
 * Sections JSX du formulaire lead, extraites de LeadModal.jsx
 * - SectionClientLinking : recherche/affichage client lié
 * - SectionContact : champs identité + téléphone + email + adresse
 * - SectionPipeline : source, statut, équipement, commercial, montant, motif perte, suivi, actions suivantes
 * - SectionSuivi : dates pipeline (appels, RDV, devis, signature)
 * - SectionActions : convertir en client, statut converti
 * - SectionNotes : notes internes + timeline
 * ============================================================================
 */

import { ListeChoix } from '@/components/ui/liste-choix';
import { useState } from 'react';
import { BanAddressInput } from '@/apps/artisan/components/shared/BanAddressInput';
import {
  Phone, Mail, ChevronDown, Target, Loader2, Wrench, Undo2, FileText,
  ChevronRight, Info, MapPinOff,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { FormField, SectionTitle, inputClass, selectClass } from '@/apps/artisan/components/FormFields';
import { formatPhoneNumber, formatPhoneDisplay } from '@/lib/utils';
import { FICHE_STATUS_CONFIG, computeVisitStatus } from './FicheTechniqueConfig';
import { useTechnicalVisit } from '@hooks/useTechnicalVisit';
import { LeadActivityTimeline } from './LeadActivityTimeline';

// ============================================================================
// CONTACT
// ============================================================================

export const SectionContact = ({ form, setField, contactFieldsDisabled, pennylaneSynced = false, emailError = null, horsZone = false }) => {
  // Hint conditionnel — évite de mentir si on prétend "synchronisé" alors qu'on
  // n'a rien aspiré du customer PL (cf bug #6, fix commit pré-remplissage contact).
  // Si tous les champs contact sont vides, c'est probablement un lead ancien
  // attaché AVANT le fix : on affiche un message d'alerte au lieu du hint.
  const hasAnyContactValue = !!(
    form.first_name || form.last_name ||
    form.email || form.phone ||
    form.address || form.postal_code || form.city
  );
  return (
  <>
    <SectionTitle>Contact</SectionTitle>
    {pennylaneSynced && hasAnyContactValue && (
      <div className="mb-2 flex items-start gap-1.5 text-xs text-secondary-600 bg-blue-50/60 border border-blue-100 rounded px-2.5 py-1.5">
        <Info className="w-3.5 h-3.5 mt-0.5 text-blue-600 shrink-0" />
        <span>
          Données synchronisées depuis Pennylane — à modifier dans Pennylane.
        </span>
      </div>
    )}
    {pennylaneSynced && !hasAnyContactValue && (
      <div className="mb-2 flex items-start gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
        <Info className="w-3.5 h-3.5 mt-0.5 text-amber-600 shrink-0" />
        <span>
          Aucune coordonnée disponible. Vérifie que le client est bien rempli dans Pennylane, puis détache/rattache le devis pour resynchroniser.
        </span>
      </div>
    )}

    <div className="grid grid-cols-2 gap-3">
      <FormField label="Prénom">
        <input
          type="text"
          value={form.first_name}
          onChange={(e) => setField('first_name', e.target.value)}
          className={inputClass}
          placeholder="Prénom"
          disabled={contactFieldsDisabled}
          autoComplete="off"
        />
      </FormField>
      <FormField label="Nom" required>
        <input
          type="text"
          value={form.last_name}
          onChange={(e) => setField('last_name', e.target.value)}
          className={inputClass}
          placeholder="Nom *"
          disabled={contactFieldsDisabled}
          autoComplete="off"
        />
      </FormField>
    </div>

    <FormField label="Société / Entreprise" className="mt-3">
      <input
        type="text"
        value={form.company_name}
        onChange={(e) => setField('company_name', e.target.value)}
        className={inputClass}
        placeholder="Optionnel — rempli si B2B"
        disabled={contactFieldsDisabled}
        autoComplete="off"
      />
    </FormField>

    <div className="grid grid-cols-2 gap-3 mt-3">
      <FormField label="Téléphone">
        <div className="relative">
          <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400" />
          <input
            type="tel"
            value={formatPhoneDisplay(form.phone)}
            onChange={(e) => setField('phone', formatPhoneNumber(e.target.value))}
            className={`${inputClass} pl-9`}
            placeholder="06 00 00 00 00"
            disabled={contactFieldsDisabled}
            autoComplete="off"
          />
        </div>
      </FormField>
      <FormField label="Tél. secondaire">
        <input
          type="tel"
          value={formatPhoneDisplay(form.phone_secondary)}
          onChange={(e) => setField('phone_secondary', formatPhoneNumber(e.target.value))}
          className={inputClass}
          placeholder="Optionnel"
          disabled={contactFieldsDisabled}
          autoComplete="off"
        />
      </FormField>
    </div>

    <FormField label="Email" className="mt-3" error={emailError}>
      <div className="relative">
        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400" />
        <input
          type="email"
          value={form.email}
          onChange={(e) => setField('email', e.target.value)}
          className={`${inputClass} pl-9`}
          placeholder="email@exemple.fr"
          disabled={contactFieldsDisabled}
          autoComplete="off"
        />
      </div>
    </FormField>

    {/* Saisie assistée BAN (2026-09-12) : suggestions d'adresses, texte validé.
        Pas de `location` côté lead : le géocodage (+ zone + commercial) reste
        dans geocodeAndAssignLead, en aval du save. */}
    <div className="mt-3">
      <BanAddressInput
        value={{ address: form.address, postalCode: form.postal_code, city: form.city }}
        onChange={(next) => {
          setField('address', next.address);
          setField('postal_code', next.postalCode);
          setField('city', next.city);
        }}
        disabled={contactFieldsDisabled}
        showLocation={false}
      />
    </div>

    <input
      type="text"
      value={form.address_complement}
      onChange={(e) => setField('address_complement', e.target.value)}
      className={`${inputClass} mt-2`}
      placeholder="Complément d'adresse"
      disabled={contactFieldsDisabled}
      autoComplete="off"
    />
    {horsZone && (
      <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
        <MapPinOff className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        <span>Hors zone : cette adresse est en dehors de la zone où l’entreprise intervient.</span>
      </p>
    )}
  </>
  );
};

// ============================================================================
// PIPELINE
// ============================================================================

export const SectionPipeline = ({
  form,
  setField,
  sources,
  commercials,
  groupedEquipmentTypes,
  projectFamilies = [],
  projectFamilyOff = null,
  canAssign = true,
}) => (
  <>
    <SectionTitle>Pipeline</SectionTitle>

    <FormField label="Source">
      <ListeChoix
        libelle="Source"
        value={form.source_id}
        onChange={(v) => setField('source_id', v)}
        options={[{ value: '', label: '— Source —' }, ...sources.map((s) => ({ value: s.id, label: s.name }))]}
      />
    </FormField>

    {/* Assistant de planification rendu en overlay dans LeadModal */}

    {/* « Projet » = liste COMMERCIALE (familles de devis, Settings → Devis) : c'est elle qui présélectionne
        l'installation d'un devis. L'équipement ci-dessous reste le référentiel d'entretien (parc client). */}
    <FormField label="Projet" className="mt-3">
      <ListeChoix
        libelle="Projet"
        value={form.project_family_key}
        onChange={(v) => setField('project_family_key', v)}
        options={[
          { value: '', label: '—' },
          ...projectFamilies.map((f) => ({ value: f.key, label: f.label })),
          ...(form.project_family_key && !projectFamilies.some((f) => f.key === form.project_family_key)
            ? [{ value: form.project_family_key, label: `${projectFamilyOff?.label || form.project_family_key} (type désactivé)` }]
            : []),
        ]}
      />
    </FormField>

    {/* Sert au chantier (gabarit du PV, proposition de contrat), aux segments de mailing et à la fiche
        technique : affiché seulement si l'organisation a des types d'équipement. */}
    {groupedEquipmentTypes.length > 0 && (
      <FormField label="Équipement (parc d'entretien)" className="mt-3">
        <div className="relative">
          <select
            value={form.equipment_type_id}
            onChange={(e) => setField('equipment_type_id', e.target.value)}
            className={selectClass}
          >
            <option value="">—</option>
            {groupedEquipmentTypes.map((groupe) => (
              <optgroup key={groupe.category?.id ?? 'sans-categorie'} label={groupe.label}>
                {groupe.types.map((type) => (
                  <option key={type.id} value={type.id}>{type.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-secondary-400 pointer-events-none" />
        </div>
      </FormField>
    )}

    {canAssign && (
      <FormField label="Commercial assigné" className="mt-3">
        <ListeChoix
          libelle="Commercial assigné"
          value={form.assigned_user_id}
          onChange={(v) => setField('assigned_user_id', v)}
          options={[{ value: '', label: '— Non assigné —' }, ...commercials.map((c) => ({ value: c.id, label: c.full_name }))]}
        />
      </FormField>
    )}
  </>
);

// ============================================================================
// ACTIONS SUIVANTES (transitions) + ACTIONS LEAD (conversion)
// ============================================================================

export const SectionActions = ({
  isEditing,
  allowedNext,
  isChangingStatus,
  handleStatusChange,
  isFinal,
  isWon,
  currentStatus,
  onRequalifyEntretien,
  isRequalifying,
  retour,
  onReactiver,
  perduParPennylane,
}) => {
  const versEntretien = !!onRequalifyEntretien && currentStatus?.label === 'Nouveau';
  const transitions = isEditing && (allowedNext.length > 0 || versEntretien);
  if (!transitions && !isFinal) return null;
  // Boutons sur UNE ligne, juste au-dessus du pied de la fiche (Eric 2026-11-21) : ils se partagent la largeur.
  const bouton = 'flex-1 min-w-0 px-2 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors min-h-[40px] disabled:opacity-50';

  return (
    <div className="border-t bg-white px-4 sm:px-6 pt-2.5 pb-2.5 shrink-0">
      {transitions && (
        <>
          <p className="text-[11px] font-bold text-secondary-400 uppercase tracking-widest mb-1.5">Action suivante</p>
          <div className="flex flex-wrap gap-1.5">
            {[...allowedNext]
              // Ordre d'affichage : avancées d'abord, puis régression, puis Perdu (exit).
              .sort((a, b) => {
                const rank = (s) =>
                  s.label === 'Perdu' ? 2 : (currentStatus && s.display_order < currentStatus.display_order ? 1 : 0);
                return rank(a) - rank(b) || a.display_order - b.display_order;
              })
              .map((status) => {
                const isPerdu = status.label === 'Perdu';
                // Régression = retour à un statut antérieur (ex. RDV planifié → Contacté après annulation de RDV) :
                // style neutre + icône retour, pour le distinguer des avancées (boutons pleins colorés).
                const isRegression = !isPerdu && currentStatus && status.display_order < currentStatus.display_order;
                return (
                  <button
                    key={status.id}
                    type="button"
                    onClick={() => handleStatusChange(status.id)}
                    disabled={isChangingStatus}
                    className={`${bouton} ${isPerdu
                      ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                      : isRegression
                      ? 'bg-secondary-50 text-secondary-700 border border-secondary-300 hover:bg-secondary-100'
                      : 'text-white hover:opacity-90'
                    }`}
                    style={(isPerdu || isRegression) ? {} : { backgroundColor: status.color }}
                  >
                    {isChangingStatus ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin inline mr-1" />
                    ) : isRegression ? (
                      <Undo2 className="h-3.5 w-3.5 inline mr-1" />
                    ) : null}
                    {status.label}
                  </button>
                );
              })}

            {versEntretien && (
              <button
                type="button"
                onClick={onRequalifyEntretien}
                disabled={isRequalifying}
                title="Requalifier ce lead en entretien"
                className={`${bouton} bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100`}
              >
                {isRequalifying
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin inline mr-1" />
                  : <Wrench className="h-3.5 w-3.5 inline mr-1" />}
                Entretien
              </button>
            )}
          </div>
        </>
      )}

      {isFinal && (
        <div className="text-sm text-secondary-500 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="italic flex items-center gap-2">
            <Target className="h-4 w-4" />
            {isWon ? 'Lead gagné — prêt à convertir en client' : 'Lead clôturé'}
          </span>
          {/* Un lead perdu se réactive : il reprend la place qu'il avait avant (src/lib/leadReactivation.js). */}
          {isEditing && !isWon && retour && onReactiver && (
            <button
              type="button"
              onClick={onReactiver}
              disabled={isChangingStatus}
              className="ml-auto px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap min-h-[40px] bg-white text-secondary-700 border border-secondary-300 hover:bg-secondary-100 disabled:opacity-50"
            >
              {isChangingStatus
                ? <Loader2 className="h-3.5 w-3.5 animate-spin inline mr-1" />
                : <Undo2 className="h-3.5 w-3.5 inline mr-1" />}
              Réactiver : retour en « {retour.label} »
            </button>
          )}
          {isEditing && !isWon && perduParPennylane && (
            <span className="basis-full text-xs text-secondary-500">
              Ce lead a un devis dans Pennylane : c’est l’état du devis qui le place. Un devis renvoyé ou rouvert dans
              Pennylane le ramène dans le pipeline.
            </span>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// NOTES + TIMELINE
// ============================================================================

export const SectionNotes = ({
  form,
  setField,
  isEditing,
  timelineEntries,
  loadingActivities,
  leadId,
  onOpenFicheTechnique,
  devisSlot,
}) => {
  // Charger le statut de la fiche technique (uniquement si lead existant)
  const { visit } = useTechnicalVisit(isEditing ? leadId : null);
  const ficheStatus = computeVisitStatus(visit);
  const ficheConfig = FICHE_STATUS_CONFIG[ficheStatus];
  const [historiqueOuvert, setHistoriqueOuvert] = useState(false);

  return (
    <>
      {/* CTA Fiche technique terrain */}
      {isEditing && (
        <>
          <SectionTitle>Information chiffrage</SectionTitle>

          <button
            type="button"
            onClick={onOpenFicheTechnique}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-lg border border-secondary-200 bg-white
                       hover:border-blue-300 hover:bg-blue-50/50 transition-colors group text-left"
          >
            <FileText className="h-5 w-5 text-blue-500 shrink-0" />
            <div className="flex-1 min-w-0">
              <span className="text-sm font-medium text-secondary-900 group-hover:text-blue-700">
                Fiche technique terrain
              </span>
              {visit?.locked && (
                <span className="text-xs text-amber-600 ml-2">Verrouillée</span>
              )}
            </div>
            <Badge className={`${ficheConfig.color} text-xs shrink-0`}>
              {ficheConfig.label}
            </Badge>
            <ChevronRight className="h-4 w-4 text-secondary-400 group-hover:text-blue-500 shrink-0" />
          </button>
        </>
      )}

      {/* Devis (injecté entre fiche technique et notes) */}
      {devisSlot}

      <SectionTitle>Notes</SectionTitle>

      <textarea
        value={form.notes}
        onChange={(e) => setField('notes', e.target.value)}
        className={`${inputClass} min-h-[100px] resize-y`}
        placeholder="Notes internes..."
        rows={3}
      />

      {/* Historique replié par défaut : on lit la fiche sans lui, on l'ouvre pour voir ce qui s'est passé. */}
      {isEditing && (
        <>
          <button
            type="button"
            onClick={() => setHistoriqueOuvert((v) => !v)}
            aria-expanded={historiqueOuvert}
            className="w-full flex items-center justify-between mt-8 pt-4 border-t border-secondary-200 text-xs font-bold text-secondary-400 uppercase tracking-widest hover:text-secondary-600"
          >
            <span>Historique{!loadingActivities && timelineEntries.length > 0 ? ` (${timelineEntries.length})` : ''}</span>
            <ChevronDown className={`h-4 w-4 transition-transform ${historiqueOuvert ? 'rotate-180' : ''}`} />
          </button>
          {historiqueOuvert && (
            <div className="mt-3">
              <LeadActivityTimeline
                entries={timelineEntries}
                isLoading={loadingActivities}
                disabled
              />
            </div>
          )}
        </>
      )}
    </>
  );
};

// ============================================================================
// DEVIS (QUOTES)
// ============================================================================

// SectionDevis extrait dans ../devis/SectionDevis.jsx
