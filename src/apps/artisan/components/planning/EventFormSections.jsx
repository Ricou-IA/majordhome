/**
 * EventFormSections.jsx
 * ============================================================================
 * Sections JSX du formulaire RDV, extraites de EventModal.jsx
 * - SectionType : type de RDV, objet, contexte, statut
 * - SectionDateTime : date, durée, heure début/fin
 * - SectionClient : recherche unifiée, bannières client/lead, champs manuels
 * - SectionCommercial : commercial assigné
 * - SectionNotes : description + notes internes
 * - SectionObjetAutre : teneur d'un RDV « Autre » (création)
 * ============================================================================
 */

import { useState } from 'react';
import {
  Clock, User, UserCircle, Tag, FileText, Wrench,
  Search, ExternalLink, Link2, X, Loader2,
  Phone, CalendarClock, CalendarPlus, MoveHorizontal, AlertTriangle,
} from 'lucide-react';
import { FormField, TextInput, SelectInput, TextArea } from '@/apps/artisan/components/FormFields';
import { formatDateFR, formatPhoneNumber, formatEuro } from '@/lib/utils';
import { formatDuree } from '@/lib/dureeFr';
import { InfoTip } from '@components/ui/info-tip';
import { DateInput } from '@components/ui/date-input';
import {
  APPOINTMENT_TYPES,
  COMMERCIAL_TYPES,
  PHONE_REQUIRED_TYPES,
  TECHNICIAN_TYPES,
} from '@services/appointments.service';
import { TechnicianSelect } from './TechnicianSelect';
import { FicheSavDepuisRdv } from './FicheSavDepuisRdv';
import { SouplesseSelect } from '@/apps/artisan/components/shared/SouplesseSelect';
import { AdresseItineraire } from '@/apps/artisan/components/shared/AdresseItineraire';
import { ClientLocationMap } from '@/apps/artisan/components/clients/ClientLocationMap';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { getOrgHeadquarters } from '@lib/territoire-config';

const DURATION_OPTIONS = [30, 45, 60, 90, 120, 180, 240].map((value) => ({ value, label: formatDuree(value) }));

/** Options de durée, la valeur courante comprise même hors liste (une journée de 8 h 30). */
const optionsDeDuree = (minutes) => {
  const n = Number(minutes);
  return !n || DURATION_OPTIONS.some((o) => o.value === n)
    ? DURATION_OPTIONS
    : [...DURATION_OPTIONS, { value: n, label: formatDuree(n) }].sort((a, b) => a.value - b.value);
};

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
// SECTION DATE & HEURE
// ============================================================================

export const SectionDateTime = ({ formData, updateField, errors, isCancelled, readOnly = false, onRequestReschedule, onRequestContinuation }) => {
  // Lecture seule (édition) : la planification se modifie via l'assistant
  // (« Modifier le RDV ») ou par glisser-déposer sur le calendrier.
  // « Programmer une suite » : le RDV courant reste tel quel, on ajoute un
  // ou plusieurs RDV sur la même carte (chantier pas fini le jour prévu).
  if (readOnly) {
    const timeRange = [formData.scheduled_start, formData.scheduled_end].filter(Boolean).join(' – ');
    const durationLabel = formData.duration_minutes ? formatDuree(Number(formData.duration_minutes)) : '';
    return (
      <div>
        <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
          <Clock className="w-4 h-4 text-secondary-500" />
          Date et heure
        </h3>
        <div className="flex items-center justify-between gap-3 px-3 py-2.5 bg-secondary-50 border border-secondary-200 rounded-lg">
          <div className="text-sm text-secondary-900 min-w-0">
            <span className="font-medium">
              {formData.scheduled_date ? formatDateFR(formData.scheduled_date) : '—'}
            </span>
            {timeRange && <span className="text-secondary-600"> · {timeRange}</span>}
            {durationLabel && <span className="text-secondary-500"> ({durationLabel})</span>}
          </div>
          {!isCancelled && (onRequestReschedule || onRequestContinuation) && (
            <div className="flex items-center gap-2 shrink-0">
              {onRequestReschedule && (
                <button
                  type="button"
                  onClick={onRequestReschedule}
                  title="Corriger la date, l’heure ou la personne (erreur de saisie). Pour un imprévu, utilisez « Décaler le RDV… »."
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-secondary-700 bg-white border border-secondary-200 rounded-lg hover:bg-secondary-100 transition-colors"
                >
                  <CalendarClock className="w-4 h-4" />
                  Modifier le RDV
                </button>
              )}
              {onRequestContinuation && (
                <button
                  type="button"
                  onClick={onRequestContinuation}
                  title="Ajouter un ou plusieurs RDV sur la même carte, sans toucher à celui-ci"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-secondary-700 bg-white border border-secondary-200 rounded-lg hover:bg-secondary-100 transition-colors"
                >
                  <CalendarPlus className="w-4 h-4" />
                  Programmer une suite
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
  <div>
    <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
      <Clock className="w-4 h-4 text-secondary-500" />
      Date et heure
    </h3>
    <div className="grid grid-cols-2 gap-4">
      <FormField label="Date" required error={errors.scheduled_date}>
        <DateInput
          libelle="Date"
          value={formData.scheduled_date}
          onChange={(v) => updateField('scheduled_date', v)}
          disabled={isCancelled}
        />
      </FormField>
      <FormField label="Durée">
        <SelectInput
          value={formData.duration_minutes}
          onChange={(v) => updateField('duration_minutes', Number(v))}
          options={optionsDeDuree(formData.duration_minutes)}
          disabled={isCancelled}
        />
      </FormField>
    </div>
    <div className="grid grid-cols-2 gap-4 mt-4">
      <FormField label="Début" required error={errors.scheduled_start}>
        <TextInput
          type="time"
          value={formData.scheduled_start}
          onChange={(v) => updateField('scheduled_start', v)}
          disabled={isCancelled}
        />
      </FormField>
      <FormField label="Fin">
        <TextInput
          type="time"
          value={formData.scheduled_end}
          onChange={(v) => updateField('scheduled_end', v)}
          disabled={isCancelled}
        />
      </FormField>
    </div>
  </div>
  );
};

// ============================================================================
// SECTION CLIENT
// ============================================================================

/** Chip « lien » de la carte contact : ouvre la cible, `×` pour délier (null = pas de délier). */
const LinkChip = ({ icon: Icon, label, title, tone, onOpen, onUnlink, unlinkTitle }) => (
  <span className={`inline-flex items-center rounded-md border text-xs shrink-0 ${tone}`}>
    <button
      type="button"
      onClick={onOpen}
      title={title}
      className="flex items-center gap-1 px-2 py-1 hover:bg-white/60 rounded-l-md transition-colors"
    >
      <Icon className="w-3.5 h-3.5" />
      {label}
      <ExternalLink className="w-3 h-3" />
    </button>
    {onUnlink && (
      <button
        type="button"
        onClick={onUnlink}
        title={unlinkTitle}
        className="px-1.5 py-1 border-l border-black/10 text-secondary-400 hover:text-red-500 rounded-r-md transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    )}
  </span>
);

export const SectionClient = ({
  formData,
  updateField,
  errors,
  isCancelled,
  selectedClient,
  selectedLead,
  // quotes : devis Pennylane de la carte (RDV d'installation = chantier), liens PDF.
  quotes = [],
  // savInterventionId : carte (intervention) liée au RDV — puce « SAV » si c'est une demande SAV.
  savInterventionId = null,
  navigate,
  handleUnlinkClient,
  handleUnlinkLead,
  showContactDetails = false,
  // leadOnly : mode « RDV Bouclage R2 » — on ne propose QUE des cartes pipeline
  // existantes (leads). Ni résultats clients, ni saisie manuelle, ni client libre.
  leadOnly = false,
  // browseLeads : cartes pipeline récentes affichées d'emblée en leadOnly (champ vide),
  // la recherche (>= 2 car.) prenant le relais dès qu'on tape.
  browseLeads = [],
  // Search
  clientSearchQuery,
  searchClient,
  searchLead,
  showClientDropdown,
  setShowClientDropdown,
  clientSearching,
  leadSearching,
  clientSearchResults,
  leadSearchResults,
  handleSelectClient,
  handleSelectLead,
}) => {
  // Cartes affichées dans le dropdown leadOnly : recherche dès 2 caractères, sinon
  // liste parcourable des cartes récentes. Hors leadOnly : recherche unifiée classique.
  const displayLeads = leadOnly
    ? (clientSearchQuery.length >= 2 ? leadSearchResults : browseLeads)
    : leadSearchResults;

  // Carte contact : photo du RDV d'abord, fiche client liée en repli.
  const showClientChip = !!selectedClient && !leadOnly;
  const contactName = [formData.client_name, formData.client_first_name].filter(Boolean).join(' ')
    || (showClientChip ? selectedClient.display_name : '')
    || selectedLead?.display_name
    || 'Sans nom';
  const contactPhone = formData.client_phone || (showClientChip ? selectedClient.phone : '') || '';
  const contactAddress = [
    formData.client_address || (showClientChip ? selectedClient.address : ''),
    [
      formData.client_postal_code || (showClientChip ? selectedClient.postal_code : ''),
      formData.client_city || (showClientChip ? selectedClient.city : ''),
    ].filter(Boolean).join(' '),
  ].filter(Boolean).join(', ');
  const [savOuvert, setSavOuvert] = useState(false);
  const { settings } = useOrgSettings();
  const siege = getOrgHeadquarters(settings);
  // Adresse affichée, éclatée pour la carte (photo du RDV, fiche liée en repli).
  const mapAddress = {
    address: formData.client_address || (showClientChip ? selectedClient.address : '') || '',
    postalCode: formData.client_postal_code || (showClientChip ? selectedClient.postal_code : '') || '',
    city: formData.client_city || (showClientChip ? selectedClient.city : '') || '',
  };
  const showContactCard = showClientChip || !!selectedLead
    || (showContactDetails && (contactName !== 'Sans nom' || contactPhone || contactAddress));

  return (
  <div>
    <h3 className="text-sm font-semibold text-secondary-900 mb-3 flex items-center gap-2">
      <User className="w-4 h-4 text-secondary-500" />
      Client
    </h3>

    {/* Carte contact UNIQUE : nom + téléphone + adresse, avec les liens (fiche client /
        carte pipeline) en chips. Une seule source affichée : la photo du RDV (formData),
        complétée par la fiche client liée quand la photo est incomplète (téléphone,
        adresse — selon le chemin de création, le RDV ne les porte pas toujours).
        Avant : trois blocs (coordonnées + bannière client + bannière lead) répétaient
        le même nom. Client masqué en leadOnly (R2 raisonne par carte, pas par client). */}
    {showContactCard && (
      <div className="mb-3 px-3 py-2.5 bg-secondary-50 border border-secondary-200 rounded-lg space-y-1.5">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-secondary-900 truncate">{contactName}</div>
            {showClientChip && selectedClient.client_number && (
              <div className="text-xs text-secondary-500">N° client {selectedClient.client_number}</div>
            )}
          </div>
          {showClientChip && (
            <LinkChip
              icon={UserCircle}
              label="Fiche"
              title="Voir la fiche client"
              tone="border-blue-200 bg-blue-50 text-blue-700"
              onOpen={() => navigate(`/clients/${selectedClient.id}`)}
              onUnlink={isCancelled ? null : handleUnlinkClient}
              unlinkTitle="Délier le client"
            />
          )}
          {savInterventionId && (
            <LinkChip
              icon={Wrench}
              label="SAV"
              title="Ouvrir la demande SAV liée à ce RDV"
              tone="border-amber-200 bg-amber-50 text-amber-700"
              onOpen={() => setSavOuvert(true)}
            />
          )}
          {selectedLead && (
            <LinkChip
              icon={Link2}
              label={selectedLead.status_label ? `Lead · ${selectedLead.status_label}` : 'Lead'}
              title="Voir dans le pipeline"
              tone="border-violet-200 bg-violet-50 text-violet-700"
              onOpen={() => navigate('/pipeline')}
              onUnlink={isCancelled ? null : handleUnlinkLead}
              unlinkTitle="Délier le lead"
            />
          )}
        </div>
        {savOuvert && savInterventionId && (
          <FicheSavDepuisRdv interventionId={savInterventionId} onClose={() => setSavOuvert(false)} />
        )}
        {contactPhone && (
          <a
            href={`tel:${contactPhone}`}
            className="flex items-center gap-1.5 text-sm text-blue-700 hover:underline w-fit"
          >
            <Phone className="w-3.5 h-3.5 shrink-0" />
            {formatPhoneNumber(contactPhone)}
          </a>
        )}
        {/* Adresse = itinéraire (Google Maps au tap, Waze en bouton) ; coordonnées
            de la fiche client liée quand elle est géocodée. */}
        <AdresseItineraire
          adresse={contactAddress}
          lat={showClientChip ? selectedClient.latitude : null}
          lng={showClientChip ? selectedClient.longitude : null}
        />
        {contactAddress && (
          <ClientLocationMap
            saved={showClientChip ? { lat: selectedClient.latitude, lng: selectedClient.longitude } : null}
            savedAddress={showClientChip ? {
              address: selectedClient.address || '', postalCode: selectedClient.postal_code || '', city: selectedClient.city || '',
            } : null}
            {...mapAddress}
            siege={siege}
            mapHeight="h-[220px]"
          />
        )}
        {/* Devis du chantier : PDF Pennylane (jamais d'URL app.pennylane.com construite). */}
        {quotes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {quotes.map((q) => {
              const label = q.quote_number_pl || q.quote_label || `#${q.pennylane_quote_id}`;
              const amount = q.quote_amount_ht != null ? ` · ${formatEuro(Number(q.quote_amount_ht))} HT` : '';
              return q.pdf_url ? (
                <a
                  key={q.id}
                  href={q.pdf_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Ouvrir le devis (PDF Pennylane)"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 hover:bg-white/60 transition-colors"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Devis {label}{amount}
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span
                  key={q.id}
                  title="PDF pas encore synchronisé depuis Pennylane"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-secondary-200 bg-white text-xs text-secondary-500"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Devis {label}{amount}
                </span>
              );
            })}
          </div>
        )}
      </div>
    )}

    {/* Recherche unifiée clients + leads (leadOnly : leads seuls, le client implicite
        d'une fiche n'empêche pas de choisir la carte à boucler). */}
    {(leadOnly ? !selectedLead : (!selectedClient && !selectedLead)) && !isCancelled && (
      <div className="relative mb-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-secondary-400" />
          <input
            type="text"
            value={clientSearchQuery}
            onChange={(e) => {
              const val = e.target.value;
              searchClient(val);
              searchLead(val);
              setShowClientDropdown(true);
            }}
            onFocus={() => {
              // leadOnly : ouvre d'emblée pour montrer la liste des cartes récentes.
              if (leadOnly || clientSearchQuery.length >= 2) setShowClientDropdown(true);
            }}
            onBlur={() => setTimeout(() => setShowClientDropdown(false), 200)}
            className="w-full pl-9 pr-9 py-2 border border-secondary-300 rounded-lg text-sm outline-none transition-colors bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            placeholder={leadOnly ? 'Rechercher une carte du pipeline…' : 'Rechercher un client ou un lead...'}
          />
          {(clientSearching || leadSearching) && (
            <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-secondary-400" />
          )}
        </div>
        {/* Dropdown résultats unifiés (leadOnly : cartes récentes ou recherche) */}
        {showClientDropdown && (leadOnly ? displayLeads.length > 0 : (clientSearchResults.length > 0 || leadSearchResults.length > 0)) && (
          <div className="absolute z-50 w-full mt-1 bg-white border border-secondary-200 rounded-lg shadow-lg max-h-60 overflow-y-auto">
            {clientSearchResults.length > 0 && !leadOnly && (
              <>
                <div className="px-3 py-1.5 bg-secondary-50 text-xs font-semibold text-secondary-500 uppercase tracking-wide border-b border-secondary-100">
                  Clients ({clientSearchResults.length})
                </div>
                {clientSearchResults.map((client) => (
                  <button
                    key={`client-${client.id}`}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectClient(client)}
                    className="w-full text-left px-3 py-2 hover:bg-blue-50 transition-colors border-b border-secondary-100 last:border-b-0"
                  >
                    <span className="text-sm font-medium text-secondary-900 block truncate">
                      {client.display_name}
                    </span>
                    <span className="text-xs text-secondary-500">
                      {client.client_number}{client.city ? ` — ${client.city}` : ''}{client.phone ? ` — ${client.phone}` : ''}
                    </span>
                  </button>
                ))}
              </>
            )}
            {displayLeads.length > 0 && (
              <>
                <div className="px-3 py-1.5 bg-violet-50 text-xs font-semibold text-violet-600 uppercase tracking-wide border-b border-secondary-100">
                  {leadOnly && clientSearchQuery.length < 2
                    ? `Cartes récentes (${displayLeads.length})`
                    : `Leads (${displayLeads.length})`}
                </div>
                {displayLeads.map((lead) => (
                  <button
                    key={`lead-${lead.id}`}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectLead(lead)}
                    className="w-full text-left px-3 py-2 hover:bg-violet-50 transition-colors border-b border-secondary-100 last:border-b-0"
                  >
                    <span className="text-sm font-medium text-secondary-900 block truncate">
                      {lead.display_name}
                    </span>
                    <span className="text-xs text-secondary-500">
                      {lead.status_label && (
                        <span
                          className="inline-block px-1.5 py-0.5 rounded text-xs mr-1"
                          style={{
                            backgroundColor: lead.status_color ? `${lead.status_color}20` : '#f3f4f6',
                            color: lead.status_color || '#6b7280',
                          }}
                        >
                          {lead.status_label}
                        </span>
                      )}
                      {lead.source_name && `· ${lead.source_name}`}
                      {lead.city && ` · ${lead.city}`}
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        )}
        {showClientDropdown && clientSearchQuery.length >= 2 && !clientSearching && !leadSearching
          && leadSearchResults.length === 0 && (leadOnly || clientSearchResults.length === 0) && (
          <div className="absolute z-50 w-full mt-1 bg-white border border-secondary-200 rounded-lg shadow-lg px-3 py-3 text-sm text-secondary-500 italic">
            {leadOnly ? 'Aucune carte du pipeline trouvée' : 'Aucun client ou lead trouvé'}
          </div>
        )}
      </div>
    )}

    {/* Séparateur saisie manuelle (jamais en leadOnly : R2 exige une carte existante) */}
    {!selectedClient && !selectedLead && !isCancelled && !leadOnly && (
      <p className="text-xs text-secondary-400 mb-2 text-center">— ou saisie manuelle —</p>
    )}

    {/* Saisie manuelle / compact : masquée dès qu'un client ou lead est lié
        (le banner ci-dessus tient lieu de « client implicite »), et jamais en leadOnly (R2). */}
    {!selectedClient && !selectedLead && !leadOnly && (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Nom" required error={errors.client_name}>
          <TextInput
            value={formData.client_name}
            onChange={(v) => updateField('client_name', v)}
            placeholder="DUPONT"
            disabled={isCancelled || !!selectedClient || !!selectedLead}
          />
        </FormField>
        <FormField label="Prénom">
          <TextInput
            value={formData.client_first_name}
            onChange={(v) => updateField('client_first_name', v)}
            placeholder="Jean"
            disabled={isCancelled || !!selectedClient || !!selectedLead}
          />
        </FormField>
      </div>
      {/* Téléphone et e-mail chacun sur sa ligne : une adresse e-mail ne tient pas en demi-colonne */}
      <div className="space-y-3">
        <FormField label="Téléphone" required={PHONE_REQUIRED_TYPES.includes(formData.appointment_type)} error={errors.client_phone}>
          <TextInput
            value={formData.client_phone}
            onChange={(v) => updateField('client_phone', v)}
            placeholder="06 12 34 56 78"
            type="tel"
            disabled={isCancelled || !!selectedClient || !!selectedLead}
          />
        </FormField>
        <FormField label="Email" error={errors.client_email}>
          <TextInput
            value={formData.client_email}
            onChange={(v) => updateField('client_email', v)}
            placeholder="client@email.com"
            type="email"
            disabled={isCancelled || !!selectedClient || !!selectedLead}
          />
        </FormField>
      </div>
      <FormField label="Adresse">
        <TextInput
          value={formData.client_address}
          onChange={(v) => updateField('client_address', v)}
          placeholder="12 rue des Lilas"
          disabled={isCancelled || !!selectedClient || !!selectedLead}
        />
      </FormField>
      <div className="grid grid-cols-2 gap-4">
        <FormField label="Code postal">
          <TextInput
            value={formData.client_postal_code}
            onChange={(v) => updateField('client_postal_code', v)}
            placeholder="40100"
            disabled={isCancelled || !!selectedClient || !!selectedLead}
          />
        </FormField>
        <FormField label="Ville">
          <TextInput
            value={formData.client_city}
            onChange={(v) => updateField('client_city', v)}
            placeholder="Dax"
            disabled={isCancelled || !!selectedClient || !!selectedLead}
          />
        </FormField>
      </div>
    </div>
    )}
  </div>
  );
};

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
