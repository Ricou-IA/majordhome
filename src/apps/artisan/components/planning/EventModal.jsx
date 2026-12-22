/**
 * EventModal.jsx - Arpet
 * ============================================================================
 * Modale de création / édition de rendez-vous (appointments).
 * Utilisée par Planning.jsx pour le CRUD des événements calendrier.
 *
 * Orchestrateur : état + composition. Extraits :
 *   - EventFormSections.jsx (SectionType, SectionClient, SectionAssignee, SectionNotes, SectionSouplesse)
 *   - EventConfirmations.jsx (CancelConfirmation, DeleteConfirmation)
 *   - SectionRepliee.jsx (sections repliées : type et objet, souplesse, notes, historique)
 *   - SectionEvenement.jsx (date, confirmation au client, imprévu) + useImprevusRdv.js (décaler / annuler avec motif)
 *   - @/lib/eventForm.js (formulaire ↔ RDV, validation, objet auto — pur)
 *   - eventActivation.js (carte du RDV : walk-in, filet doublon, carte du client)
 *   - useEventClientLinking.js (client / carte pipeline liés)
 *   - useEventSaveActions.js (classique, assistant, re-planification, suite)
 *   - useAppointmentEntretien.js (entretien lié, pour les certificats)
 *   - EventModalFrame.jsx (en-tête / pied)
 * ============================================================================
 */

import { estTypeAdaptable } from '@/lib/souplesse';
import { ConfirmationClientSection } from './ConfirmationClientSection';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { CertificatsSection } from '@/apps/artisan/components/entretiens/CertificatsSection';
import { getAppointmentTypeConfig, COMMERCIAL_TYPES, APPOINTMENT_TYPES, FREE_TYPES } from '@services/appointments.service';
import { useLeadCommercials } from '@hooks/useLeads';
import { useLinkedPennylaneQuotes } from '@hooks/usePennylane';
import { resolveCommercialMemberId, dureeImposee, typesSelonModules } from '@/lib/planningEvents';
import { moduleActif } from '@/lib/modules';
import { useAuth } from '@/contexts/AuthContext';
import { useOrgSettings } from '@hooks/useOrgSettings';
import { useDureeContratClient } from '@hooks/useTournees';
import { construireReglages } from '@/lib/tournee/reglages.js';
import { toast } from 'sonner';
import { MODAL_PANEL_PHONE } from '@/lib/modalClasses';
import { CancelConfirmation, DeleteConfirmation } from './EventConfirmations';
import { SchedulingAssistant } from './scheduling/SchedulingAssistant';
import { DuplicateLeadDialog } from '../shared/DuplicateLeadDialog';
import { SectionRepliee, HistoriqueReplie } from './SectionRepliee';
import {
  SectionType,
  SectionAssignee,
  SectionNotes,
  SectionSouplesse,
  SectionObjetAutre,
} from './EventFormSections';
import { SectionClient } from './EventSectionClient';
import {
  VT_PHONE_REQUIRED_MESSAGE, appointmentToForm, newEventForm, linkedClientFromAppointment,
  linkedLeadFromAppointment, linkedClientFromPrefill, applyFieldChange, validateEventForm,
} from '@/lib/eventForm';
import { useEventClientLinking } from './useEventClientLinking';
import { useEventSaveActions } from './useEventSaveActions';
import { DemandeSavSection } from './DemandeSavSection';
import { DemandeSavDuRdv } from './DemandeSavDuRdv';
import { PlannedOrderFields } from './scheduling/PlannedOrderFields';
import { ParcoursJournee } from './ParcoursJournee';
import { useCoordonneesRdv } from '@hooks/useCoordonneesRdv';
import { useAppointmentEntretien } from './useAppointmentEntretien';
import { EventModalHeader, EventModalFooter, EventModalEtat } from './EventModalFrame';
import { pastillesEtatRdv } from '@/lib/etatRdv';
import { JoursDePoseSection } from './JoursDePoseSection';
import { SectionEvenement } from './SectionEvenement';
import { MotifImprevuField } from './MotifImprevuField';
import { useImprevusRdv } from './useImprevusRdv';

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

/**
 * Modale création / édition de rendez-vous
 *
 * @param {Object} props
 * @param {boolean} props.isOpen
 * @param {'create'|'edit'} props.mode
 * @param {Object|null} props.appointment - Données RDV (mode edit)
 * @param {string|null} props.defaultDate - Date par défaut (mode create, YYYY-MM-DD)
 * @param {string|null} props.defaultTime - Heure par défaut (mode create, HH:MM)
 * @param {string|null} [props.defaultMemberId] - team_members.id de la personne visée (clic dans son couloir du planning) : le créneau est posé d'office dans sa colonne
 * @param {number|null} [props.defaultDuration] - durée voulue en minutes (clic-glissé dans le planning) ; null = durée du type
 * @param {Object|null} props.prefillClient - Client à pré-lier (mode create) — pré-remplit les champs et lie le RDV au client
 * @param {Array} props.members - Liste des techniciens
 * @param {string} [props.orgId] - core org_id (pour recherche client/lead)
 * @param {string} [props.userId] - user id (pour création lead auto)
 * @param {Function} props.onClose
 * @param {Function} props.onSave - (formData) => Promise<boolean>
 * @param {Function} props.onDelete - () => Promise
 * @param {Function} props.onCancel - ({ motif, commentaire }) => Promise (annulation avec motif, src/lib/imprevus.js)
 * @param {Function} [props.onRetablir] - ({ force }) => Promise<{ ok, conflits? }> : rétablir un RDV annulé
 * @param {Function} [props.onOpenAppointment] - (rdv) => void : ouvrir un autre jour du même chantier / de la même carte
 * @param {boolean} props.isSaving
 * @param {Object|null} [props.attachContext] - Rattachement direct depuis un kanban : { leadId?, interventionId?, lockedType? }. Le type est figé et la carte pré-liée.
 *   Options de la carte d'origine : subjectLabel (objet « SAV + Entretien »), multi (plusieurs créneaux),
 *   mergeOverlapping + plannedOrder { teamSize, days, onChange, disabled } (pers. × jours d'un SAV / chantier),
 *   chantierId (RDV d'installation), fullDayClick (un clic = la journée), defaultDuration (minutes),
 *   commercials + fixedAssigneeId (VT du pipeline : la colonne du commercial de la carte, ids `commercials`),
 *   submitSlots(slots) (création confiée à l'appelant, ex. scheduleEntretien), sideExtra (bloc ajouté à droite).
 * @param {(slots: object[], created: object[]) => Promise<void>|void} [props.onCreated] - suites de l'écran d'origine après création
 */
export function EventModal({
  isOpen,
  mode = 'create',
  appointment = null,
  defaultDate = null,
  defaultTime = null,
  defaultMemberId = null,
  defaultDuration = null,
  prefillClient = null,
  members = [],
  orgId,
  userId,
  onClose,
  onSave,
  onDelete,
  onCancel,
  onRetablir = null,
  onOpenAppointment = null,
  isSaving = false,
  attachContext = null,
  onCreated = null,
}) {
  // État du formulaire
  const [formData, setFormData] = useState({});
  const [errors, setErrors] = useState({});
  const [confirmAction, setConfirmAction] = useState(null); // 'cancel' | 'delete' | null
  // Créneaux posés via l'assistant INTÉGRÉ (création VT/entretien/SAV/install)
  const [assistantSlots, setAssistantSlots] = useState([]);
  // Re-planification (édition) : ré-ouvre l'assistant créneaux pour déplacer le RDV
  // (date/heure/personne). 'imprevu' = « Décaler le RDV… » (motif obligatoire, noté au journal).
  // « Modifier le RDV » (correction sans motif) retiré le 2026-12-04 (Eric : « même usage »).
  const [rescheduleMode, setRescheduleMode] = useState(false); // false | 'imprevu'
  // Programmer une suite (édition) : ré-ouvre l'assistant pour AJOUTER un ou
  // plusieurs RDV sur la même carte (chantier pas fini le jour prévu, 2ᵉ visite
  // d'entretien). Le RDV courant n'est pas touché.
  const [continuationMode, setContinuationMode] = useState(false);
  // Aperçu de la tournée d'une personne (clic sur son prénom dans la grille) : { memberId, date } | null
  const [apercu, setApercu] = useState(null);
  // Ce que la fenêtre vient d'écrire sur le RDV (confirmation au client) : le bandeau d'état le suit.
  const [ecritLocal, setEcritLocal] = useState({});
  // Gestes « Choisir / Ajouter / Retirer » sous les parcours, branchés par l'assistant
  const slotActionsRef = useRef(null);
  // Décalages qu'impliquerait la pose, par personne retenue (remontés par son parcours) :
  // écrits à la création seulement si TOUT tient dans la souplesse des RDV concernés.
  const [decalagesParPersonne, setDecalagesParPersonne] = useState({});
  const rappelsDecalage = useRef(new Map());
  const onDecalagePour = (cle) => {
    if (!rappelsDecalage.current.has(cle)) {
      rappelsDecalage.current.set(cle, (d) => setDecalagesParPersonne((prev) => {
        if ((prev[cle] ?? null) === d) return prev;
        const next = { ...prev };
        if (d) next[cle] = d; else delete next[cle];
        return next;
      }));
    }
    return rappelsDecalage.current.get(cle);
  };
  const decalagesAPoser = useMemo(() => {
    const entrees = Object.values(decalagesParPersonne);
    if (entrees.some((d) => d.liste.length > 0 && !d.applicable)) return [];
    const parId = new Map();
    entrees.forEach((d) => d.liste.forEach((x) => {
      const deja = parId.get(x.id);
      if (!deja || x.debutMinutesApres > deja.debutMinutesApres) parId.set(x.id, x);
    }));
    return [...parId.values()];
  }, [decalagesParPersonne]);
  const navigate = useNavigate();

  const { isOrgAdmin } = useAuth();
  const { settings: orgSettings } = useOrgSettings();
  const souplesseDefaut = construireReglages(orgSettings).souplesse_defaut_minutes;

  // `members` prop = team_members actifs (techniciens + commerciaux + admin) de Planning.jsx,
  // assignés dynamiquement selon le type.
  const allTeamMembers = useMemo(() => members || [], [members]);

  const isEdit = mode === 'edit';
  const isCancelled = appointment?.status === 'cancelled';

  // Client et carte pipeline liés (recherche unifiée, sélection, fiche complétée)
  const {
    selectedClient, setSelectedClient, selectedClientView, selectedLead, setSelectedLead,
    showClientDropdown, setShowClientDropdown,
    clientSearchQuery, clientSearchResults, clientSearching, searchClient, clearClientSearch,
    leadSearchResults, leadSearching, searchLead, clearLeadSearch, recentPipelineCards,
    handleSelectClient, handleUnlinkClient, handleSelectLead, handleUnlinkLead,
  } = useEventClientLinking({ orgId, isOpen, isEdit, appointment, appointmentType: formData.appointment_type, setFormData });

  // Installation = un chantier : lien vers le(s) devis Pennylane de la carte.
  // Filtré par chantier quand le RDV en porte un (un lead peut avoir plusieurs
  // chantiers) ; devis validés d'abord, sinon tout ce qui est rattaché.
  const installLeadId = isEdit && appointment?.appointment_type === 'installation'
    ? appointment?.lead_id || null
    : null;
  const { linkedQuotes: installQuotesAll } = useLinkedPennylaneQuotes(installLeadId, {
    chantierId: appointment?.chantier_id || null,
  });
  const installQuotes = useMemo(() => {
    const validated = installQuotesAll.filter((q) => q.is_validated);
    return validated.length > 0 ? validated : installQuotesAll;
  }, [installQuotesAll]);

  // --------------------------------------------------------------------------
  // Assistant créneaux (Bloc B) — pilotage par type (CRÉATION ; l'édition garde le picker classique)
  // - VT (commercial) → colonnes commerciaux SÉLECTIONNABLES (pas d'owner figé
  //   ici, contrairement au pipeline) → le commercial choisi alimente assigned_commercial_id.
  // - Entretien/SAV/Installation → colonnes techniciens.
  // - « Autre » → colonnes = tous les membres (soi en 1ʳᵉ colonne), client optionnel.
  // --------------------------------------------------------------------------
  const isCommercialType = COMMERCIAL_TYPES.includes(formData.appointment_type);
  // « Autre » / « Congés » : sans client ni carte — nom facultatif, personnes = toute l'équipe.
  const isFreeType = FREE_TYPES.includes(formData.appointment_type);
  // Congés : pas de bloc Client du tout, journée entière au clic, un objet par personne.
  const isLeave = formData.appointment_type === 'leave';
  // RDV Bouclage R2 : rattachement STRICT à une carte pipeline existante (leadOnly).
  // On ne saisit jamais un client libre ; on ne crée jamais de lead (zéro doublon).
  const isClosing = formData.appointment_type === 'rdv_closing';
  // Tous les types en CRÉATION utilisent l'assistant (grille jour × colonnes par personne),
  // y compris « Autre » (colonnes = tous les membres). En édition, l'assistant revient
  // via « Décaler le RDV… » (rescheduleMode) ou « Programmer une suite » (continuationMode) ;
  // sinon la planification est en lecture seule.
  const usesAssistant = !isEdit || !!rescheduleMode || continuationMode;
  // Vue édition « au repos » (ni re-planification ni suite) : sections annexes + actions danger.
  const editIdle = isEdit && !rescheduleMode && !continuationMode;
  // Bloc contrat (R5) : un Entretien posé à la main prend la durée du contrat du client.
  const { dureeMinutes: dureeContratClient } = useDureeContratClient(
    orgId, selectedClient?.id || null, usesAssistant && formData.appointment_type === 'maintenance',
  );
  // Ouverture depuis une fiche client (prefillClient) → client implicite :
  // on masque entièrement le bloc Client (inutile de rappeler la fiche, on y est déjà).
  const fromFiche = !!prefillClient;
  const commercialMembers = useMemo(
    () => (allTeamMembers || []).filter((m) => ['commercial', 'admin'].includes(m.role)),
    [allTeamMembers],
  );
  // Édition classique d'un RDV commercial : la personne est `assigned_commercial_id`.
  // L'id stocké vient du pipeline (commercials.id) ou du planning (team_members.id) →
  // résolu en team_members.id à chaque rendu (jamais figé : `commercials` arrive en
  // async). Null si non commercial. Sert à l'affichage (SectionAssignee), à la garde
  // « une personne » (validate) et au save (report du legacy « commercial en technicien »).
  const { commercials } = useLeadCommercials(orgId);
  const commercialMemberId = useMemo(() => (
    isCommercialType
      ? resolveCommercialMemberId({
        assignedCommercialId: formData.assigned_commercial_id || null,
        technicianIds: formData.technicianIds || [],
        members: commercialMembers,
        commercials,
      })
      : null
  ), [isCommercialType, formData.assigned_commercial_id, formData.technicianIds, commercialMembers, commercials]);
  // team_member de l'utilisateur connecté → pré-affectation « Autre » à soi par défaut.
  const currentMemberId = useMemo(
    () => (allTeamMembers || []).find((m) => m.user_id === userId)?.id || null,
    [allTeamMembers, userId],
  );
  // Mode colonnes de l'assistant selon le type : VT→commerciaux, entretien/SAV/install→techniciens, « Autre »/« Congés »→tous.
  const assistantAssigneeType = isCommercialType
    ? 'commercial'
    : (isFreeType ? 'all' : 'technician');
  // « Autre » / « Congés » : place l'utilisateur connecté en 1ʳᵉ colonne (défaut naturel, réaffectable en cliquant une autre colonne).
  const assistantMembers = useMemo(() => {
    if (!isFreeType || !currentMemberId) return allTeamMembers;
    const mine = (allTeamMembers || []).filter((m) => m.id === currentMemberId);
    const others = (allTeamMembers || []).filter((m) => m.id !== currentMemberId);
    return [...mine, ...others];
  }, [allTeamMembers, isFreeType, currentMemberId]);
  // Objet « lead-like » consommé par l'assistant (pré-remplit nom/objet). Pas
  // d'owner figé depuis EventModal → assigned_user_id null (colonnes sélectionnables).
  const schedulingLead = useMemo(() => ({
    last_name: formData.client_name || '',
    first_name: formData.client_first_name || '',
    phone: formData.client_phone || '',
    email: formData.client_email || '',
    address: formData.client_address || '',
    city: formData.client_city || '',
    postal_code: formData.client_postal_code || '',
    assigned_user_id: null,
  }), [
    formData.client_name, formData.client_first_name, formData.client_phone,
    formData.client_email, formData.client_address, formData.client_city,
    formData.client_postal_code,
  ]);

  // Entretien/SAV lié (pour la section certificats)
  const entretien = useAppointmentEntretien({
    isOpen, isEdit, clientId: appointment?.client_id, appointmentType: appointment?.appointment_type,
  });
  const entretienStatus = entretien?.workflow_status || null;

  // Mettre à jour un champ (avec auto-calcul heures) et effacer son erreur
  const updateField = useCallback((field, value) => {
    setFormData((prev) => applyFieldChange(prev, field, value));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: null }));
    }
  }, [errors]);

  // Validation du chemin classique (édition, création « Autre »)
  const validate = useCallback(() => {
    const { errors: newErrors, phoneMissing } = validateEventForm(formData, {
      isFreeType, isCommercialType, commercialMemberId, isEdit, originalType: appointment?.appointment_type,
      clientLie: !!selectedClient || !!selectedLead, originalEmail: appointment?.client_email,
    });
    if (phoneMissing) toast.error(VT_PHONE_REQUIRED_MESSAGE);
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [formData, isCommercialType, isFreeType, commercialMemberId, isEdit, appointment, selectedClient, selectedLead]);

  // Imprévus (édition) : place du jour, avertissements, motif du décalage
  const imprevus = useImprevusRdv({ orgId, appointment: isEdit ? appointment : null });

  const {
    batchSaving, setBatchSaving, duplicatePrompt, setDuplicatePrompt, resumeDuplicate,
    handleSave, handleCreateFromAssistant, handleRescheduleSave, handleContinuationSave,
  } = useEventSaveActions({
    orgId, userId, isEdit, appointment, attachContext, formData, setErrors, validate,
    selectedClient, selectedLead, isCommercialType, isFreeType, isLeave, isClosing, fromFiche,
    commercialMemberId, allTeamMembers, assistantSlots, onSave, onClose, onCreated,
    decalages: decalagesAPoser,
    onRescheduled: rescheduleMode === 'imprevu' ? imprevus.noterDecalage : null,
  });

  // --------------------------------------------------------------------------
  // Initialiser le formulaire
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!isOpen) return;

    setErrors({});
    setConfirmAction(null);
    setAssistantSlots([]);
    setBatchSaving(false);
    setRescheduleMode(false);
    setContinuationMode(false);
    setEcritLocal({});

    if (isEdit && appointment) {
      // Mode édition : pré-remplir avec les données existantes, restaurer client et carte liés
      setFormData(appointmentToForm(appointment));
      setSelectedClient(linkedClientFromAppointment(appointment));
      setSelectedLead(linkedLeadFromAppointment(appointment));
    } else {
      // Mode création : valeurs par défaut
      setFormData(newEventForm({ defaultDate, defaultTime, lockedType: attachContext?.lockedType, prefillClient }));
      setSelectedClient(linkedClientFromPrefill(prefillClient));
      setSelectedLead(null);
    }

    clearClientSearch();
    clearLeadSearch();
    setShowClientDropdown(false);
  }, [
    isOpen, mode, appointment, defaultDate, defaultTime, prefillClient, isEdit, clearClientSearch, clearLeadSearch, attachContext,
    setBatchSaving, setSelectedClient, setSelectedLead, setShowClientDropdown,
  ]);

  // Type config pour le badge coloré
  const typeConfig = useMemo(
    () => getAppointmentTypeConfig(formData.appointment_type),
    [formData.appointment_type]
  );

  // Types proposés selon le point d'entrée (Bloc A)
  // - kanban (attachContext.lockedType) -> type figé
  // - fiche / planning -> Visite Technique / Entretien / SAV / Autre (PAS Installation,
  //   PAS RDV Commercial legacy). On garde toujours le type courant pour l'affichage en édition.
  const typeLocked = Boolean(attachContext?.lockedType);
  // Déverrouillage inline du type en édition, réservé à l'org_admin (god-mode) :
  // corriger un RDV mal catégorisé sans repasser par la re-planification. Le picker
  // classique reste verrouillé pour les autres rôles.
  const canRetypeInline = isEdit && isOrgAdmin && !isCancelled && !typeLocked;
  const availableTypes = useMemo(() => {
    if (attachContext?.lockedType) {
      return APPOINTMENT_TYPES.filter(t => t.value === attachContext.lockedType);
    }
    const allowed = ['rdv_technical', 'rdv_closing', 'maintenance', 'service', 'leave', 'other'];
    return typesSelonModules(
      APPOINTMENT_TYPES.filter(t => allowed.includes(t.value) || t.value === formData.appointment_type),
      { entretiens: moduleActif(orgSettings, 'entretiens'), courant: formData.appointment_type },
    );
  }, [attachContext, formData.appointment_type, orgSettings]);

  // Lieu du RDV (parcours de la journée) : client géocodé, sinon adresse saisie
  const { coords: coordsRdv } = useCoordonneesRdv({
    orgId,
    clientId: usesAssistant && !isFreeType ? (selectedClient?.id || null) : null,
    address: usesAssistant && !isFreeType ? formData.client_address : null,
    postalCode: usesAssistant && !isFreeType ? formData.client_postal_code : null,
    city: usesAssistant && !isFreeType ? formData.client_city : null,
  });

  // Blocs Type et Client : dans la colonne de droite de l'assistant (création, re-planification,
  // suite), sinon dans le formulaire classique (édition au repos). Une seule définition.
  const sectionType = (
    <SectionType
      formData={formData}
      updateField={updateField}
      errors={errors}
      isEdit={isEdit}
      isCancelled={isCancelled}
      selectedLead={selectedLead}
      availableTypes={availableTypes}
      typeLocked={typeLocked}
      hideSubject={usesAssistant}
      allowTypeChange={canRetypeInline && !continuationMode}
      retypeHint={canRetypeInline && !rescheduleMode && !continuationMode
        ? 'Admin : corriger le type recrée la carte liée (entretien, visite…) et conserve la date.'
        : null}
    />
  );
  const sectionClient = ((!fromFiche || isClosing) && !isLeave) ? (
    <SectionClient
      formData={formData}
      updateField={updateField}
      errors={errors}
      isCancelled={isCancelled}
      showContactDetails={isEdit}
      leadOnly={isClosing}
      browseLeads={recentPipelineCards}
      selectedClient={selectedClientView}
      selectedLead={selectedLead}
      quotes={installQuotes}
      savInterventionId={isEdit && appointment?.appointment_type === 'service' ? appointment.intervention_id || null : null}
      navigate={navigate}
      handleUnlinkClient={handleUnlinkClient}
      handleUnlinkLead={handleUnlinkLead}
      clientSearchQuery={clientSearchQuery}
      searchClient={searchClient}
      searchLead={searchLead}
      showClientDropdown={showClientDropdown}
      setShowClientDropdown={setShowClientDropdown}
      clientSearching={clientSearching}
      leadSearching={leadSearching}
      clientSearchResults={clientSearchResults}
      leadSearchResults={leadSearchResults}
      handleSelectClient={handleSelectClient}
      handleSelectLead={handleSelectLead}
    />
  ) : null;
  // « pers. × jours » d'une carte SAV / chantier (le moteur fusionne les clics d'un même horaire)
  const plannedOrder = attachContext?.plannedOrder || null;

  // Parcours de la journée de chaque personne d'un créneau posé, le RDV inséré à son heure.
  // Personne = team_members.id (techniciens, commerciaux du planning) ou commercials.id (VT du
  // pipeline : relié à sa ressource planning par le profil, pour son point de départ).
  const personneDe = (id) => {
    const tm = allTeamMembers.find((m) => m.id === id);
    if (tm) return { key: id, ids: [id], displayName: tm.display_name || 'Technicien', color: tm.calendar_color };
    const com = (attachContext?.commercials || []).find((x) => x.id === id);
    const tmCom = com ? allTeamMembers.find((m) => m.user_id && m.user_id === com.profile_id) : null;
    return {
      key: id,
      ids: tmCom ? [id, tmCom.id] : [id],
      displayName: com?.full_name || com?.name || tmCom?.display_name || 'Commercial',
      color: tmCom?.calendar_color,
    };
  };
  const personnesDuCreneau = (slot) => {
    const ids = slot.technicianIds?.length ? slot.technicianIds : (slot.assignedCommercialId ? [slot.assignedCommercialId] : []);
    return ids.map(personneDe);
  };
  const rdvParcours = useMemo(() => ({
    appointment_type: formData.appointment_type,
    client_name: formData.client_name,
    client_first_name: formData.client_first_name,
    address: formData.client_address,
    postal_code: formData.client_postal_code,
    city: formData.client_city,
  }), [formData.appointment_type, formData.client_name, formData.client_first_name,
    formData.client_address, formData.client_postal_code, formData.client_city]);
  // Comparaison (clic sur des prénoms, Eric 2026-11-11) : avec un créneau posé ce jour-là,
  // chaque personne comparée voit sa journée AVEC ce RDV et peut être retenue (« Choisir ») ou
  // ajoutée (intervention à plusieurs) ; sans créneau, sa tournée telle qu'elle est.
  const comparees = apercu?.memberIds || [];
  const creneauxDuJour = apercu
    ? assistantSlots.map((slot, index) => ({ slot, index })).filter(({ slot }) => slot.date === apercu.date)
    : [];
  const avecParcours = !isFreeType && (assistantSlots.length > 0 || comparees.length > 0);
  const boutonPied = 'rounded-md px-2 py-1 text-xs font-medium transition-colors';
  // Les itinéraires se lisent côte à côte (comparer deux personnes) ; les cartes s'empilent.
  const rendreParcours = (partie) => {
    const blocs = [];
    assistantSlots.forEach((slot, index) => {
      const retenus = personnesDuCreneau(slot);
      retenus.forEach((pers) => blocs.push(
        <ParcoursJournee
          key={`${slot.date}-${slot.startTime}-${pers.key}`}
          slot={slot}
          personne={pers}
          coords={coordsRdv}
          rdv={rdvParcours}
          partie={partie}
          onDecalage={partie === 'liste' ? onDecalagePour(`${slot.date}-${slot.startTime}-${pers.key}`) : undefined}
        >
          <div className="flex items-center justify-between gap-2 border-t border-secondary-100 pt-2">
            <span className="text-xs font-medium text-emerald-700">Retenu{retenus.length > 1 ? ' · à plusieurs' : ''}</span>
            {retenus.length > 1 && (
              <button type="button" onClick={() => slotActionsRef.current?.retirer(index, pers.key)}
                className={`${boutonPied} text-secondary-600 hover:bg-secondary-100`}>
                Retirer
              </button>
            )}
          </div>
        </ParcoursJournee>,
      ));
    });
    comparees.forEach((memberId) => {
      const pers = personneDe(memberId);
      if (creneauxDuJour.length === 0) {
        blocs.push(
          <ParcoursJournee
            key={`apercu-${memberId}-${apercu.date}`}
            slot={{ date: apercu.date, startTime: null }}
            personne={pers}
            coords={null}
            rdv={rdvParcours}
            apercu
            partie={partie}
          />,
        );
        return;
      }
      creneauxDuJour.forEach(({ slot, index }) => {
        if (personnesDuCreneau(slot).some((p) => p.ids.includes(memberId))) return;
        blocs.push(
          <ParcoursJournee
            key={`option-${slot.date}-${slot.startTime}-${memberId}`}
            slot={slot}
            personne={pers}
            coords={coordsRdv}
            rdv={rdvParcours}
            partie={partie}
            titre={`Option · ${pers.displayName}`}
          >
            <div className="flex flex-wrap items-center gap-1.5 border-t border-secondary-100 pt-2">
              <button type="button" onClick={() => slotActionsRef.current?.choisir(index, memberId)}
                className={`${boutonPied} bg-primary-600 text-white hover:bg-primary-700`}>
                Choisir {pers.displayName.split(' ')[0]}
              </button>
              {!isCommercialType && (
                <button type="button" onClick={() => slotActionsRef.current?.ajouter(index, memberId)}
                  className={`${boutonPied} border border-primary-300 text-primary-700 hover:bg-primary-50`}>
                  Ajouter (à plusieurs)
                </button>
              )}
            </div>
          </ParcoursJournee>,
        );
      });
    });
    return (
      <div className={partie === 'liste' ? 'flex flex-wrap items-start gap-3 [&>*]:w-[19rem] [&>*]:shrink-0' : 'space-y-3'}>
        {blocs.slice(0, 6)}
      </div>
    );
  };
  const parcours = avecParcours ? rendreParcours('liste') : null;
  const parcoursCarte = avecParcours ? rendreParcours('carte') : null;

  // Notes remplies (résumé de la section repliée)
  const nbNotes = [formData.description, formData.internal_notes].filter((t) => String(t || '').trim()).length;

  // Si fermée, on ne rend rien
  if (!isOpen) return null;

  // ==========================================================================
  // RENDU
  // ==========================================================================
  return (
    <>
      {/* Overlay transparent — laisse passer les clics sur le calendrier. Ouverte depuis une
          carte (attachContext) : voile qui bloque l'écran derrière (un clic ouvrirait une autre carte). */}
      <div className={`fixed inset-0 ${attachContext ? 'z-[60] bg-black/40' : 'z-40 pointer-events-none'}`} />

      {/* Panel modale — taille uniforme pour tous les types de RDV (largeur de la grille assistant).
          Sous `sm` (téléphone) le gabarit partagé MODAL_PANEL_PHONE le passe en plein écran. */}
      <div className={`fixed sm:inset-4 sm:m-auto sm:h-fit sm:max-h-[calc(100vh-2rem)] sm:w-full ${usesAssistant ? (parcours ? 'max-w-none' : (sectionClient ? 'max-w-7xl' : 'max-w-6xl')) : 'max-w-2xl'} bg-white rounded-xl shadow-2xl ${attachContext ? 'z-[61]' : 'z-50'} flex flex-col overflow-hidden ${MODAL_PANEL_PHONE}`}>
        <EventModalHeader
          typeConfig={typeConfig}
          title={continuationMode ? 'Programmer une suite' : (isEdit ? 'Modifier le RDV' : 'Nouveau RDV')}
          subtitle={isEdit ? appointment?.client_name : null}
          onClose={onClose}
        />

        {/* État du RDV (édition) : fixe, lisible sans défiler */}
        {isEdit && appointment && (
          <EventModalEtat
            typeLabel={typeConfig.label}
            pastilles={pastillesEtatRdv({ ...appointment, ...ecritLocal }, {
              position: imprevus.position,
              auteur: allTeamMembers.find((m) => m.user_id && m.user_id === (ecritLocal.client_confirmed_by ?? appointment.client_confirmed_by))?.display_name?.split(' ')[0] || null,
            })}
            onRetablir={isCancelled && onRetablir ? onRetablir : null}
          />
        )}

        {/* ---- Contenu scrollable ---- */}
        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6">
          {/* Confirmation annulation */}
          {confirmAction === 'cancel' && (
            <CancelConfirmation
              onConfirm={onCancel}
              avertissements={[imprevus.avertAnnulation, imprevus.effetAnnulation]}
              onBack={() => setConfirmAction(null)}
              isSaving={isSaving}
            />
          )}

          {/* Confirmation suppression */}
          {confirmAction === 'delete' && (
            <DeleteConfirmation
              appointmentSubject={formData.subject || formData.client_name}
              onConfirm={onDelete}
              onBack={() => setConfirmAction(null)}
              isSaving={isSaving}
            />
          )}

          {/* Formulaire principal */}
          {!confirmAction && (
            <div className="space-y-6">
              {/* Événement (édition au repos, Eric 2026-12-04) : date et heure, confirmation au
                  client et imprévu dans un seul bloc. « Un imprévu ? » = décaler ou annuler avec
                  motif (« Modifier le RDV », même usage, retiré le 2026-12-04).
                  Le déplacement reste possible par glisser-déposer au calendrier. */}
              {!usesAssistant && (
                <SectionEvenement
                  formData={formData}
                  isCancelled={isCancelled}
                  // « Suite » sans carte liée (RDV « Autre » / « Congés » libre) = simple nouveau RDV : pas proposé.
                  onSuite={
                    (appointment?.lead_id || appointment?.intervention_id || !isFreeType)
                      ? () => {
                        setAssistantSlots([]);
                        setContinuationMode(true);
                      }
                      : null
                  }
                  onDecaler={editIdle ? () => {
                    setAssistantSlots([]);
                    setRescheduleMode('imprevu');
                  } : null}
                  onAnnuler={editIdle ? () => setConfirmAction('cancel') : null}
                  // Confirmé au client / rappel SMS : enregistrés tout de suite.
                  confirmation={isEdit && !isCancelled && appointment?.id ? (
                    <ConfirmationClientSection
                      appointment={appointment}
                      orgId={orgId}
                      teamMembers={allTeamMembers}
                      onEcrit={(ligne) => { setEcritLocal((l) => ({ ...l, ...ligne })); setFormData((f) => ({
                        ...f,
                        time_flex_minutes: ligne.time_flex_minutes ?? f.time_flex_minutes,
                        hour_confirmed_at: ligne.hour_confirmed_at ?? f.hour_confirmed_at,
                      })); }}
                    />
                  ) : null}
                />
              )}

              {/* Client : masqué si on vient d'une fiche (implicite) et pour des Congés
                  (une absence n'a pas de client). Sinon recherche/lien (« Autre » inclus →
                  lié au client, sans carte kanban).
                  Bouclage R2 : toujours affiché (même depuis une fiche) en mode leadOnly —
                  la sélection d'une carte pipeline existante est obligatoire. */}
              {!usesAssistant && sectionClient}

              {/* RDV d'une carte SAV : la demande (problème décrit, urgence) se lit ici, sans
                  ouvrir la fiche SAV — le RDV ne la porte pas, elle est relue sur la carte. */}
              {!usesAssistant && isEdit && appointment?.appointment_type === 'service' && appointment?.intervention_id && (
                <DemandeSavDuRdv orgId={orgId} interventionId={appointment.intervention_id} />
              )}

              {/* Autres jours du RDV (Eric 2026-11-25 : « on n'a que la date du jour ») :
                  installation = jours de pose du client par chantier ; entretien / SAV = RDV
                  de la même carte. Les autres jours s'y suppriment. */}
              {editIdle && (
                (appointment?.appointment_type === 'installation' && appointment?.lead_id)
                || (['service', 'maintenance'].includes(appointment?.appointment_type) && appointment?.intervention_id)
              ) && (
                <JoursDePoseSection
                  orgId={orgId}
                  appointment={appointment}
                  members={allTeamMembers}
                  disabled={isCancelled}
                  onOpenAppointment={onOpenAppointment}
                />
              )}

              {/* Assistant créneaux INTÉGRÉ : création VT/entretien/SAV/install.
                  Colonnes filtrées par type (VT→commerciaux/direction, entretien/SAV→techs).
                  key=type → remise à zéro propre des créneaux quand on change de type. */}
              {usesAssistant && (
                <SchedulingAssistant
                  key={formData.appointment_type}
                  embedded
                  onSlotsChange={setAssistantSlots}
                  lead={schedulingLead}
                  orgId={orgId}
                  assigneeType={assistantAssigneeType}
                  fixedAssigneeId={attachContext?.fixedAssigneeId || null}
                  commercials={attachContext?.commercials || commercialMembers}
                  members={assistantMembers}
                  appointmentTypeLabel={typeConfig.label}
                  appointmentTypeValue={formData.appointment_type}
                  defaultDuration={attachContext?.defaultDuration || dureeContratClient || dureeImposee(formData.appointment_type) || Number(formData.duration_minutes) || 60}
                  // Bloc entier au clic : entretien = durée du contrat, VT = 1 h (dureeImposee).
                  fixedDuration={formData.appointment_type === 'maintenance' ? dureeContratClient : dureeImposee(formData.appointment_type)}
                  initialDate={(rescheduleMode || continuationMode)
                    ? (formData.scheduled_date || null)
                    // Création depuis un créneau du calendrier : l'assistant s'ouvre sur ce jour.
                    : (!isEdit ? defaultDate : null)}
                  // Clic dans le couloir d'une personne du planning : son créneau est déjà posé.
                  initialSlot={!isEdit && defaultMemberId && defaultDate && defaultTime
                    ? { memberId: defaultMemberId, date: defaultDate, startTime: defaultTime, duration: defaultDuration }
                    : null}
                  // Installation : N jours ; Congés : N jours d'absence en une saisie, un clic
                  // sur la personne = sa journée (une partie de journée reste possible au glisser).
                  fullDayClick={isLeave || !!attachContext?.fullDayClick}
                  // Congés : un RDV par personne, chacun sur SES horaires (jamais l'horaire
                  // du premier cliqué pour tous : la fin de journée des autres restait libre).
                  regrouperJournees={!isLeave}
                  multi={!rescheduleMode && (formData.appointment_type === 'installation' || isLeave || !!attachContext?.multi)}
                  mergeOverlapping={!!attachContext?.mergeOverlapping}
                  expectedTeamSize={plannedOrder?.teamSize ?? null}
                  expectedDays={plannedOrder?.days ?? null}
                  // Fenêtre unique de pose d'un RDV (Eric 2026-11-11) : grille à gauche ; type,
                  // client, pers. × jours puis créneaux à droite — sans ascenseur sur un écran de bureau.
                  sideBySide
                  sidePanel={(
                    <div className="space-y-4">
                      {/* Décalage « imprévu » : le motif d'abord, l'avertissement si le client avait l'heure. */}
                      {rescheduleMode === 'imprevu' && (
                        <div className="space-y-2 rounded-lg border border-secondary-200 p-3">
                          {imprevus.avertDecalage && (
                            <p className="text-sm text-st-attente bg-st-attente-bg rounded-lg px-3 py-2">{imprevus.avertDecalage}</p>
                          )}
                          <MotifImprevuField
                            valeur={imprevus.motifDecalage}
                            onChange={imprevus.setMotifDecalage}
                            question="Pourquoi décaler ?"
                            erreur={imprevus.motifDecalage.motif ? imprevus.verdictDecalage.erreur : null}
                          />
                        </div>
                      )}
                      {sectionType}
                      {/* RDV « Autre » : ce qu'il est, obligatoire à la création. */}
                      {!isEdit && formData.appointment_type === 'other' && (
                        <SectionObjetAutre
                          valeur={formData.description || ''}
                          onChange={(v) => updateField('description', v)}
                          error={errors.description || null}
                        />
                      )}
                      {/* Souplesse à la prise de RDV (Entretien / SAV) : jusqu'où ce RDV pourra glisser
                          ensuite. L'écran d'origine qui porte déjà le sien (sideExtra) le garde. */}
                      {/* Demande SAV : saisie (RDV SAV libre) ou rappel de celle de la carte d'origine */}
                      {!isEdit && formData.appointment_type === 'service' && (attachContext?.demandeSav ? (
                        <DemandeSavSection mode="lecture" description={attachContext.demandeSav.description} urgence={attachContext.demandeSav.urgence} />
                      ) : !attachContext?.interventionId && (
                        <DemandeSavSection
                          mode="saisie"
                          description={formData.sav_description || ''}
                          urgence={formData.sav_urgency || null}
                          onDescription={(v) => updateField('sav_description', v)}
                          onUrgence={(v) => updateField('sav_urgency', v)}
                          error={errors.sav_description || null}
                          sansFiche={!selectedClient}
                        />
                      ))}
                      {!isEdit && !attachContext?.souplesseGeree && estTypeAdaptable(formData.appointment_type) && (
                        <SectionSouplesse
                          formData={formData}
                          updateField={updateField}
                          isCancelled={false}
                          souplesseDefaut={souplesseDefaut}
                        />
                      )}
                      {attachContext?.sideExtra}
                      {plannedOrder && (
                        <PlannedOrderFields
                          teamSize={plannedOrder.teamSize}
                          days={plannedOrder.days}
                          onChange={plannedOrder.onChange}
                          disabled={plannedOrder.disabled}
                        />
                      )}
                    </div>
                  )}
                  sidePanelClient={sectionClient}
                  sidePanelBas={parcours}
                  sidePanelCarte={parcoursCarte}
                  onApercuChange={isFreeType ? null : setApercu}
                  actionsRef={slotActionsRef}
                  allowMoveExisting
                />
              )}

              {/* Assigné classique : édition + « Autre » (sinon l'assistant gère les colonnes) */}
              {!usesAssistant && (
                <SectionAssignee
                  formData={formData}
                  updateField={updateField}
                  allTeamMembers={allTeamMembers}
                  commercialMemberId={commercialMemberId}
                  errors={errors}
                  isCancelled={isCancelled}
                />
              )}

              {/* Type et objet : replié (le type ne change que par un admin, l'objet rarement). */}
              {!usesAssistant && (
                <SectionRepliee
                  titre="Type et objet"
                  resume={[typeConfig.label, formData.subject ? `« ${formData.subject} »` : null].filter(Boolean).join(' · ')}
                  ouverte={!!errors.appointment_type}
                >
                  {sectionType}
                </SectionRepliee>
              )}

              {/* Souplesse : édition uniquement (à la création par l'assistant, la
                  souplesse est demandée à la pose ; « Autre » prend le défaut d'org). */}
              {isEdit && !continuationMode && estTypeAdaptable(formData.appointment_type) && (
                <SectionRepliee titre="Souplesse">
                  <SectionSouplesse
                    formData={formData}
                    updateField={updateField}
                    isCancelled={isCancelled}
                    souplesseDefaut={souplesseDefaut}
                  />
                </SectionRepliee>
              )}

              {/* Notes : édition + « Autre » uniquement. Dans le flux assistant, le RDV va
                  droit au but (type + créneau) ; objet auto, notes éditables après coup. */}
              {!usesAssistant && (
                <SectionRepliee
                  titre="Notes"
                  resume={nbNotes ? `(${nbNotes})` : null}
                >
                  <SectionNotes
                    formData={formData}
                    updateField={updateField}
                    isCancelled={isCancelled}
                  />
                </SectionRepliee>
              )}

              {/* Mouchard : qui a créé / déplacé / annulé ce RDV, et par où (édition seule). */}
              {editIdle && appointment?.id && (
                <HistoriqueReplie appointmentId={appointment.id} />
              )}

              {/* Certificats d'entretien — un par equipement.
                  Meme section que la fiche entretien : le technicien saisit
                  depuis son RDV, chaque certificat reste rattache a son
                  equipement et le compteur avance. */}
              {editIdle && entretien && ['maintenance', 'service'].includes(formData.appointment_type) && !isCancelled && (
                <div className={`${entretienStatus === 'realise' ? 'bg-green-50 border-green-200' : 'bg-emerald-50 border-emerald-200'} border rounded-lg p-4`}>
                  <CertificatsSection item={entretien} onCloseModal={onClose} />
                </div>
              )}
            </div>
          )}
        </div>

        {/* ---- Footer ---- */}
        {!confirmAction && (
          <EventModalFooter
            showDangerActions={editIdle && !isCancelled}
            onRequestDelete={() => setConfirmAction('delete')}
            inAssistantMode={rescheduleMode || continuationMode}
            onBack={() => {
              setAssistantSlots([]);
              setRescheduleMode(false);
              setContinuationMode(false);
            }}
            onClose={onClose}
            isCancelled={isCancelled}
            usesAssistant={usesAssistant}
            rescheduleMode={rescheduleMode}
            continuationMode={continuationMode}
            slotCount={assistantSlots.length}
            assistantDisabled={batchSaving || assistantSlots.length === 0
              || (rescheduleMode === 'imprevu' && !imprevus.verdictDecalage.ok)
              || (isClosing && !rescheduleMode && !continuationMode && !selectedLead)}
            batchSaving={batchSaving}
            onAssistantSubmit={continuationMode ? handleContinuationSave : (rescheduleMode ? handleRescheduleSave : handleCreateFromAssistant)}
            isEdit={isEdit}
            isSaving={isSaving}
            onSave={handleSave}
          />
        )}
      </div>

      {/* Filet anti-doublon walk-in : lier la carte existante ou créer quand même */}
      <DuplicateLeadDialog
        open={!!duplicatePrompt}
        candidates={duplicatePrompt?.candidates || []}
        primaryActionLabel="Lier le RDV à ce lead"
        onPrimaryAction={(c) => resumeDuplicate({ action: 'link', leadId: c.id })}
        onCreateAnyway={() => resumeDuplicate({ action: 'create' })}
        onCancel={() => setDuplicatePrompt(null)}
      />
    </>
  );
}

export default EventModal;
