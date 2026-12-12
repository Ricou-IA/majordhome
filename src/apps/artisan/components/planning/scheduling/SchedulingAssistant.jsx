/**
 * SchedulingAssistant.jsx - Majord'home Artisan
 * ============================================================================
 * Assistant de planification multi-créneaux conscient de la dispo PAR PERSONNE.
 * Remplace SchedulingPanel : "jour d'abord" + colonnes par membre + empilage
 * de plusieurs créneaux (fix du bug mono-créneau).
 *
 * Modèle : 1 créneau = 1 appointment + N techs. Multi-créneau = N appointments.
 * L'assistant NE CRÉE RIEN — il retourne `slots[]` via onConfirm ; le caller
 * appelle appointmentsService.createAppointmentBatch.
 *
 * `appointment_type` n'est PAS par-slot : il vient du contexte (appointmentTypeValue).
 *
 * Composé de :
 *  - DayResourceGrid (jour × colonnes par membre, drag pour poser)
 *  - SlotDraftList (liste des créneaux empilés + édition des techs par créneau)
 *  - TechnicianSelect (réutilisé dans SlotDraftList)
 *
 * @version 1.0.0 - Bloc B stage 2 (assistant créneaux)
 * ============================================================================
 */

import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { CalendarCheck, Loader2, X, FileText, User } from 'lucide-react';
import { toast } from 'sonner';
import { DayResourceGrid } from './DayResourceGrid';
import { SlotDraftList } from './SlotDraftList';
import { AssignSlotModal } from './AssignSlotModal';
import { useQueryClient } from '@tanstack/react-query';
import { useTeamDayAvailability } from '@hooks/useAppointments';
import { appointmentKeys } from '@hooks/cacheKeys';
import { appointmentsService } from '@services/appointments.service';
import { patchDeplacement, patchRetour } from '@/lib/deplacementRdv';
import { logger } from '@lib/logger';
import { findMemberConflicts } from '@/lib/scheduleConflicts';
import { fusionnerCreneau, basculerJournee, etatCommande } from '@/lib/installOrder';
import { formatDateForInput, computeEndTime } from '@/lib/utils';
import { dureeImposee } from '@/lib/planningEvents';

/** 60 → « 1 h00 », 90 → « 1 h30 » (même forme que l'ancienne note « Bloc contrat »). */
const formatDureeHeures = (minutes) =>
  `${Math.floor(minutes / 60)} h${String(minutes % 60).padStart(2, '0')}`;

// ============================================================================
// HELPERS
// ============================================================================

/** Date du prochain jour ouvré (saute samedi/dimanche, semaine Lun-Ven) au format YYYY-MM-DD. */
function defaultStartDate() {
  const d = new Date();
  if (d.getDay() === 6) d.setDate(d.getDate() + 2); // samedi → lundi
  else if (d.getDay() === 0) d.setDate(d.getDate() + 1); // dimanche → lundi
  return formatDateForInput(d);
}

/** UUID compatible (fallback si crypto.randomUUID indispo). */
function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `slot-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

// ============================================================================
// COMPOSANT
// ============================================================================

/**
 * @param {Object} props
 * @param {Object} props.lead - lead/client courant (pré-remplit objet + assigned_user_id)
 * @param {string} props.orgId - core org_id
 * @param {Array} [props.commercials] - [{ id, full_name, role? }] (colonnes en mode commercial — filtrées role commercial/admin)
 * @param {Array} [props.members] - [{ id, display_name, calendar_color, default_availability, role }] (colonnes en mode technician — filtrées role technician)
 * @param {'commercial'|'technician'} [props.assigneeType]
 * @param {string|null} [props.fixedAssigneeId] - (mode commercial) id du commercial figé (= owner de la carte) : la grille n'affiche QUE sa colonne. null → tous les commerciaux.
 * @param {string} [props.appointmentTypeLabel] - libellé affiché du type de RDV
 * @param {number} [props.defaultDuration]
 * @param {number|null} [props.fixedDuration]  bloc contrat : un clic pose la durée entière (DayResourceGrid)
 * @param {string} [props.defaultSubjectPrefix]
 * @param {boolean} [props.multi] - false = 1 créneau (parité) ; true = multi-créneau
 * @param {Function} props.onConfirm - (slots[]) => void  (mode autonome, avec bouton)
 * @param {Function} props.onCancel
 * @param {boolean} [props.isLoading]
 * @param {boolean} [props.embedded] - mode intégré : pas de header/objet/notes/boutons ;
 *   remonte les créneaux en continu via onSlotsChange (le host gère objet/notes/confirmation).
 * @param {Function} [props.onSlotsChange] - (slots[]) => void  (mode embedded, doit être stable)
 * @param {string|null} [props.initialDate] - YYYY-MM-DD : jour affiché à l'ouverture
 *   (re-planification → date actuelle du RDV). null → prochain jour ouvré.
 * @param {{ memberId: string, date: string, startTime: string, duration?: (number|null) }|null} [props.initialSlot]
 *   créneau déjà choisi par l'opérateur (clic dans le couloir d'une personne du planning) : posé
 *   à l'ouverture si cette personne a une colonne ; sans durée, il prend celle du type et la suit.
 * @param {boolean} [props.mergeOverlapping] - commande « personnes × jours » (installation,
 *   SAV) : un clic sur une journée qui porte déjà un créneau au même horaire AJOUTE la
 *   personne à ce créneau au lieu d'en créer un second (un jour = un RDV à N techniciens).
 * @param {number|null} [props.expectedTeamSize] - personnes attendues par jour (commande de la carte)
 * @param {number|null} [props.expectedDays] - jours attendus (commande de la carte)
 * @param {boolean} [props.fullDayClick] - journée entière : un clic sur une personne (en-tête
 *   ou colonne) la pose / la retire sur sa journée de travail (`basculerJournee`) ; le
 *   glisser reste possible pour une partie de journée (installation, congés).
 * @param {boolean} [props.regrouperJournees] - (fullDayClick) true = les personnes cliquées
 *   le même jour forment UN RDV à l'horaire du premier (installation) ; false = un RDV par
 *   personne, chacun sur ses horaires (congés).
 */
export function SchedulingAssistant({
  lead,
  orgId,
  commercials = [],
  members = [],
  assigneeType = 'commercial',
  fixedAssigneeId = null,
  appointmentTypeLabel = 'Visite technique',
  // NB: le type de RDV (appointment_type) est appliqué par le CALLER via le
  // contexte partagé de createAppointmentBatch — pas par l'assistant. Ici il ne
  // sert qu'à formuler la note de durée imposée (VT = 1 h, entretien = barème).
  appointmentTypeValue = null,
  defaultDuration = 30,
  fixedDuration = null,
  defaultSubjectPrefix,
  multi = false,
  onConfirm,
  onCancel,
  isLoading = false,
  embedded = false,
  // Deux colonnes sur grand écran (grille | créneaux, objet, notes) : la fiche qui l'héberge
  // s'élargit et n'a plus d'ascenseur (Eric 2026-11-11). Défaut : empilé, comme partout ailleurs.
  sideBySide = false,
  // Contenu placé en tête de la colonne de droite (sideBySide) : type, client, pers. × jours
  // de la fenêtre « Nouveau RDV », fenêtre unique de pose d'un RDV.
  sidePanel = null,
  // Contenu placé sous la grille (sideBySide) : parcours de la journée (itinéraire + carte).
  sidePanelBas = null,
  // Carte du parcours, sous le type et les créneaux (sideBySide) — la liste reste en colonne
  sidePanelCarte = null,
  // Colonne client, entre la grille et la colonne type (sideBySide) : saisie du client quand il
  // n'est pas connu (« Nouveau RDV » du planning) — la colonne de droite garde type, créneaux et déroulé.
  sidePanelClient = null,
  // Personnes comparées (clic sur leur prénom) : ({ memberIds, date } | null) => void
  onApercuChange = null,
  // Ref remplie des gestes sur un créneau posé (index dans les créneaux remontés) :
  // { choisir(i, memberId), ajouter(i, memberId), retirer(i, memberId) } — boutons sous les parcours
  actionsRef = null,
  // Glisser les RDV existants de la grille pour réorganiser la journée (enregistré tout de suite)
  allowMoveExisting = false,
  onSlotsChange,
  initialDate = null,
  initialSlot = null,
  mergeOverlapping = false,
  expectedTeamSize = null,
  expectedDays = null,
  fullDayClick = false,
  regrouperJournees = true,
}) {
  const subjectPrefix = defaultSubjectPrefix || appointmentTypeLabel;

  // Mode commercial : assignation portée par la carte (assigned_commercial_id),
  // pas choisie ici. La colonne affichée = le commercial figé (fixedAssigneeId).
  const commercialMode = assigneeType === 'commercial';

  // Colonnes affichées = membres assignables selon le type, FILTRÉS par rôle.
  // Mirror de la convention SectionAssignee (EventFormSections.jsx) :
  //   - 'technician' → role === 'technician'
  //   - 'commercial' → role === 'commercial' || role === 'admin'
  //   - inconnu / membre sans rôle → conservé (fallback).
  // En mode commercial avec fixedAssigneeId → on ne garde QUE ce commercial
  // (la dispo affichée est celle du commercial assigné à la carte).
  // Source unique : la liste filtrée est passée à DayResourceGrid (colonnes) ET
  // à SlotDraftList (sélecteur par créneau, masqué en mode commercial).
  const columnMembers = useMemo(() => {
    if (commercialMode) {
      const mapped = (commercials || [])
        .filter((c) => !c.role || c.role === 'commercial' || c.role === 'admin')
        .map((c) => ({
          id: c.id,
          display_name: c.full_name || c.display_name || 'Commercial',
          calendar_color: c.calendar_color || '#6366F1',
          default_availability: c.default_availability || null,
          role: c.role,
        }));
      if (fixedAssigneeId) {
        return mapped.filter((c) => c.id === fixedAssigneeId);
      }
      return mapped;
    }
    if (assigneeType === 'technician') {
      return (members || []).filter((m) => !m.role || m.role === 'technician');
    }
    return members || [];
  }, [commercialMode, assigneeType, commercials, members, fixedAssigneeId]);

  // Membre(s) posé(s) par défaut sur un nouveau créneau.
  // Mode commercial : le commercial figé (fixedAssigneeId) ou, à défaut,
  // l'owner du lead — son id pilote le rendu de la colonne + les conflits.
  // Il est retiré de l'output final (technicianIds: []) dans handleSubmit.
  const defaultTechIds = useMemo(() => {
    if (commercialMode) {
      const target = fixedAssigneeId || lead?.assigned_user_id || null;
      if (target && columnMembers.some((m) => m.id === target)) return [target];
      return [];
    }
    return [];
  }, [commercialMode, fixedAssigneeId, lead?.assigned_user_id, columnMembers]);

  const [selectedDate, setSelectedDate] = useState(() => initialDate || defaultStartDate());
  // Créneau venu du planning : posé d'office dans la colonne de la personne cliquée (si le
  // type de RDV lui en donne une). `dureeLibre` = clic simple, la durée suit celle du type.
  const [draftSlots, setDraftSlots] = useState(() => {
    if (!initialSlot?.memberId || !columnMembers.some((m) => m.id === initialSlot.memberId)) return [];
    const duration = initialSlot.duration || fixedDuration || defaultDuration;
    return [{
      id: newId(),
      date: initialSlot.date,
      startTime: initialSlot.startTime,
      endTime: computeEndTime(initialSlot.startTime, duration),
      duration,
      technicianIds: Array.from(new Set([initialSlot.memberId, ...defaultTechIds])),
      dureeLibre: !initialSlot.duration,
    }];
  });
  const [subject, setSubject] = useState(() => {
    const name = `${lead?.first_name || ''} ${lead?.last_name || ''}`.trim();
    return name ? `${subjectPrefix} - ${name}` : subjectPrefix;
  });
  const [notes, setNotes] = useState('');
  // Créneau dont on a vidé le sélecteur, en attente de réponse (« Qui prend ce RDV ? »).
  // Un RDV a toujours une personne (Eric, 2026-09-16/17 : « on décide sur l'instant ») :
  // poser = poser dans la colonne de quelqu'un, la modale n'est que le filet du
  // sélecteur inline vidé. Annuler retire le créneau.
  const [assignPromptSlot, setAssignPromptSlot] = useState(null);

  // Bloc contrat : un créneau posé porte la durée du moment. Si elle change (autre
  // client choisi, durée du contrat arrivée après la pose), le créneau est faux —
  // on le retire et on le dit. Vécu 2026-10-31 : MAZEL ERIC (2 poêles, 162 min)
  // puis MAZEL PHILIPPE (1 poêle, 90 min) → RDV posé à 162 min.
  // Exception : le créneau venu d'un clic simple du planning n'a pas de durée choisie —
  // il garde son heure et sa personne, et prend la nouvelle durée.
  const dureeDuType = fixedDuration || defaultDuration;
  const dureePosee = useRef(dureeDuType);
  const fixedDurationPosee = useRef(fixedDuration);
  const creneauxPoses = useRef(draftSlots);
  creneauxPoses.current = draftSlots;
  useEffect(() => {
    const fixeChange = fixedDurationPosee.current !== fixedDuration;
    if (!fixeChange && dureePosee.current === dureeDuType) return;
    fixedDurationPosee.current = fixedDuration;
    dureePosee.current = dureeDuType;
    const avant = creneauxPoses.current;
    const apres = avant
      .filter((s) => s.dureeLibre || !fixeChange)
      .map((s) => (s.dureeLibre
        ? { ...s, duration: dureeDuType, endTime: computeEndTime(s.startTime, dureeDuType) }
        : s));
    if (avant.length === 0 || (!fixeChange && !avant.some((s) => s.dureeLibre))) return;
    setDraftSlots(apres);
    if (apres.length < avant.length) toast.info('Durée du rendez-vous modifiée : reposez le créneau.');
  }, [fixedDuration, dureeDuType]);

  // RDV du jour sélectionné (avec technician_ids) pour les colonnes.
  const { dayAppointments: rdvsDuJour } = useTeamDayAvailability(orgId, selectedDate);
  // Déplacements en cours d'écriture, affichés AVANT la réponse de la base (Eric 2026-11-11 :
  // « une latence qui crée une sensation ça n'a pas marché ») : id → champs à substituer,
  // retirés une fois la base relue, ou à l'échec (le RDV revient alors à sa place).
  const [enCours, setEnCours] = useState({});
  const dayAppointments = useMemo(() => (Object.keys(enCours).length
    ? (rdvsDuJour || []).map((a) => (enCours[a.id] ? { ...a, ...enCours[a.id] } : a))
    : rdvsDuJour), [rdvsDuJour, enCours]);
  const afficherTout = useCallback((id, champs) => {
    setEnCours((prev) => {
      const next = { ...prev };
      if (champs) next[id] = champs; else delete next[id];
      return next;
    });
  }, []);

  // Colonnes de la fenêtre (sideBySide) : grille · client (si non rattaché) · type · parcours.
  // Le parcours prend une colonne quand l'écran le permet (xl sans client, 2xl avec), sinon il
  // passe sous la grille ; la carte prend la sienne un cran plus large (2xl / 1800 px), sinon
  // elle reste sous les créneaux. Classes écrites en entier : Tailwind ne lit pas les noms composés.
  const grilleColonnes = sidePanelClient
    ? (sidePanelBas
      ? 'lg:grid-cols-[minmax(0,1fr)_17rem_17rem] 2xl:grid-cols-[minmax(28rem,1fr)_17rem_17rem_fit-content(39rem)] min-[1800px]:grid-cols-[minmax(28rem,1fr)_17rem_17rem_fit-content(39rem)_24rem]'
      : 'lg:grid-cols-[minmax(0,1fr)_17rem_17rem]')
    : (sidePanelBas
      ? 'lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(28rem,1fr)_17rem_fit-content(39rem)] 2xl:grid-cols-[minmax(28rem,1fr)_17rem_fit-content(39rem)_24rem]'
      : 'lg:grid-cols-[minmax(0,1fr)_17rem]');

  // Déplacer un RDV existant : enregistré tout de suite (comme le glisser du planning), avec
  // « Annuler » dans la notification. Parcours, colonnes et planning se rafraîchissent.
  const queryClient = useQueryClient();
  const appliquer = useCallback(async (aptId, { horaire, reaffectation }) => {
    const { error } = await appointmentsService.moveAppointment(aptId, horaire);
    if (error) throw error;
    if (reaffectation) {
      const { error: errPers } = await appointmentsService.updateAppointment(aptId, reaffectation);
      if (errPers) throw errPers;
    }
  }, []);
  const handleMoveAppointment = useCallback(async ({ apt, ...vers }) => {
    const patch = patchDeplacement(apt, vers);
    if (patch.inchange) return;
    // Affiché à sa nouvelle place tout de suite, pendant l'écriture
    const affichage = (pt) => ({
      scheduled_date: pt.horaire.scheduled_date,
      scheduled_start: pt.horaire.scheduled_start,
      scheduled_end: pt.horaire.scheduled_end,
      duration_minutes: pt.horaire.duration_minutes,
      ...(pt.reaffectation?.technicianIds ? { technician_ids: pt.reaffectation.technicianIds } : {}),
      ...(pt.reaffectation && 'assigned_commercial_id' in pt.reaffectation ? { assigned_commercial_id: pt.reaffectation.assigned_commercial_id } : {}),
    });
    afficherTout(apt.id, affichage(patch));
    const rafraichir = () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all(orgId) })
      .finally(() => afficherTout(apt.id, null));
    try {
      await appliquer(apt.id, patch);
      rafraichir();
      const qui = [apt.client_name, apt.client_first_name].filter(Boolean).join(' ') || apt.subject || 'RDV';
      toast.success(`${qui} déplacé à ${vers.startTime}`, {
        action: {
          label: 'Annuler',
          onClick: async () => {
            const retour = patchRetour(apt, patch.reaffectation);
            afficherTout(apt.id, affichage(retour));
            try { await appliquer(apt.id, retour); }
            catch (err) { logger.error('[SchedulingAssistant] annulation déplacement', err); toast.error('Annulation impossible'); }
            rafraichir();
          },
        },
      });
    } catch (err) {
      logger.error('[SchedulingAssistant] déplacement RDV', err);
      afficherTout(apt.id, null);
      toast.error('Déplacement refusé');
      rafraichir();
    }
  }, [appliquer, queryClient, orgId, afficherTout]);

  // --- Poser un créneau depuis la grille (toujours dans la colonne d'une personne) ---
  const handlePlaceSlot = useCallback(({ memberId, date, startTime, endTime, duration }) => {
    const slot = {
      id: newId(),
      date,
      startTime,
      endTime,
      duration: duration || defaultDuration,
      technicianIds: Array.from(new Set([memberId, ...defaultTechIds])),
    };
    setDraftSlots((prev) => {
      if (!multi) return [slot];
      // Commande « personnes × jours » : même journée, même horaire ⇒ on ajoute la
      // personne au créneau existant (un jour = un RDV à N techniciens).
      return mergeOverlapping ? fusionnerCreneau(prev, slot) : [...prev, slot];
    });
  }, [multi, defaultDuration, defaultTechIds, mergeOverlapping]);

  // --- Journée entière d'une personne (clic sur son prénom / sa colonne) : pose ou retire ---
  const handleToggleDay = useCallback(({ memberId, date, startTime, endTime, duration }) => {
    const slot = { id: newId(), date, startTime, endTime, duration, technicianIds: [memberId] };
    setDraftSlots((prev) => (multi ? basculerJournee(prev, slot, { regrouper: regrouperJournees }) : [slot]));
  }, [multi, regrouperJournees]);

  const handleAssignPrompt = useCallback((ids) => {
    const slotId = assignPromptSlot?.id;
    if (slotId && ids?.length) {
      setDraftSlots((prev) => prev.map((s) => (s.id === slotId ? { ...s, technicianIds: ids } : s)));
    }
    setAssignPromptSlot(null);
  }, [assignPromptSlot]);

  // Annuler la modale = retirer le créneau : pas de RDV sans personne.
  const handleAssignCancel = useCallback(() => {
    const slotId = assignPromptSlot?.id;
    if (slotId) setDraftSlots((prev) => prev.filter((s) => s.id !== slotId));
    setAssignPromptSlot(null);
  }, [assignPromptSlot]);

  // --- Ajouter / retirer un tech sur un créneau ---
  // Vider le sélecteur inline rouvre le filet sur ce créneau (jamais vide).
  const handleToggleTech = useCallback((slotId, techId) => {
    setDraftSlots((prev) => {
      const next = prev.map((s) => {
        if (s.id !== slotId) return s;
        const has = (s.technicianIds || []).includes(techId);
        return {
          ...s,
          technicianIds: has
            ? s.technicianIds.filter((id) => id !== techId)
            : [...(s.technicianIds || []), techId],
        };
      });
      const emptied = next.find((s) => s.id === slotId && !(s.technicianIds || []).length);
      if (emptied) setAssignPromptSlot(emptied);
      return next;
    });
  }, []);

  const handleRemoveSlot = useCallback((slotId) => {
    setDraftSlots((prev) => prev.filter((s) => s.id !== slotId));
  }, []);

  // --- Conflits par créneau (somme des conflits sur tous ses techs) ---
  const conflictsBySlot = useMemo(() => {
    const map = {};
    draftSlots.forEach((slot) => {
      let count = 0;
      (slot.technicianIds || []).forEach((tid) => {
        count += findMemberConflicts(
          { date: slot.date, startTime: slot.startTime, endTime: slot.endTime },
          tid,
          dayAppointments,
        ).length;
      });
      map[slot.id] = count;
    });
    return map;
  }, [draftSlots, dayAppointments]);

  const totalConflicts = useMemo(
    () => Object.values(conflictsBySlot).reduce((a, b) => a + b, 0),
    [conflictsBySlot],
  );

  // Créneaux ASSIGNÉS seulement : un créneau en attente dans le filet n'est ni
  // remonté au host ni soumis — invariant « pas de RDV sans personne ».
  const assignedSlots = useMemo(
    () => draftSlots.filter((s) => (s.technicianIds || []).length > 0),
    [draftSlots],
  );

  // État de la commande (personnes × jours) sur les créneaux en brouillon :
  // on prévient, on ne bloque pas (« on décide sur l'instant »).
  const commande = useMemo(
    () => etatCommande({ teamSize: expectedTeamSize, days: expectedDays }, draftSlots),
    [expectedTeamSize, expectedDays, draftSlots],
  );

  // Comparaison : les personnes cliquées (re-clic = retirer), le jour affiché suit la grille.
  // Avec un créneau posé, chacune voit sa journée AVEC ce RDV ; sans créneau, telle qu'elle est.
  const [comparaison, setComparaison] = useState([]);
  useEffect(() => {
    onApercuChange?.(comparaison.length ? { memberIds: comparaison, date: selectedDate } : null);
  }, [comparaison, selectedDate, onApercuChange]);
  const basculerComparaison = useCallback((id) => {
    setComparaison((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }, []);

  // --- Mode intégré (embedded) : remonte en continu les créneaux au host (EventModal),
  // sans bouton de confirmation interne. Objet/notes/subject sont gérés par le host. ---
  const emittedSlots = useMemo(
    () => assignedSlots.map((s) => ({
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime || null,
      duration: s.duration || defaultDuration,
      technicianIds: commercialMode ? [] : (s.technicianIds || []),
      assignedCommercialId: commercialMode ? (s.technicianIds?.[0] || null) : null,
    })),
    [assignedSlots, defaultDuration, commercialMode],
  );
  useEffect(() => {
    if (embedded) onSlotsChange?.(emittedSlots);
  }, [embedded, emittedSlots, onSlotsChange]);

  // Gestes depuis les parcours : retenir une personne (seule), l'ajouter (intervention à
  // plusieurs), la retirer — jamais un créneau sans personne.
  useEffect(() => {
    if (!actionsRef) return;
    const changer = (i, f) => {
      const id = assignedSlots[i]?.id;
      if (!id) return;
      setDraftSlots((prev) => prev.map((s) => (s.id === id ? { ...s, technicianIds: f(s.technicianIds || []) } : s)));
    };
    actionsRef.current = {
      choisir: (i, memberId) => changer(i, () => [memberId]),
      ajouter: (i, memberId) => changer(i, (ids) => (ids.includes(memberId) ? ids : [...ids, memberId])),
      retirer: (i, memberId) => changer(i, (ids) => (ids.length > 1 ? ids.filter((x) => x !== memberId) : ids)),
    };
  }, [actionsRef, assignedSlots]);

  // --- Confirmation : remonte les slots[] au format du contrat ---
  // slots = [{ date, startTime, endTime, duration, technicianIds, assignedCommercialId, subject, notes }]
  // Mode technician : `technicianIds` porte les techniciens sélectionnés.
  // Mode commercial : l'assignation N'EST PAS dans technicianIds (sort []). Deux cas :
  //   - figé (fixedAssigneeId, ex. VT pipeline) : le caller pose assigned_commercial_id
  //     lui-même → il ignore assignedCommercialId (rétrocompat).
  //   - sélectionnable (fixedAssigneeId=null, ex. VT depuis EventModal) : la colonne
  //     choisie est portée par `assignedCommercialId` → le caller la recopie sur le RDV.
  const handleSubmit = useCallback(() => {
    if (assignedSlots.length === 0) return;
    const slots = assignedSlots.map((s) => ({
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime || null,
      duration: s.duration || defaultDuration,
      technicianIds: commercialMode ? [] : (s.technicianIds || []),
      assignedCommercialId: commercialMode ? (s.technicianIds?.[0] || null) : null,
      subject: subject.trim() || subjectPrefix,
      notes: notes.trim() || null,
    }));
    onConfirm?.(slots);
  }, [assignedSlots, defaultDuration, commercialMode, subject, subjectPrefix, notes, onConfirm]);

  const assigneeLabel = commercialMode
    ? 'Commercial(aux)'
    : assigneeType === 'technician' ? 'Technicien(s)' : 'Personne(s)';

  // Affichage du membre dans l'en-tête : en mode commercial figé, le nom du
  // commercial assigné à la carte (parité avec l'ancien SchedulingPanel) ;
  // sinon le libellé générique.
  const assigneeDisplay = useMemo(() => {
    if (commercialMode && fixedAssigneeId) {
      const assigned = columnMembers.find((m) => m.id === fixedAssigneeId);
      if (assigned) return assigned.display_name;
      return 'Aucun commercial assigné';
    }
    return assigneeLabel;
  }, [commercialMode, fixedAssigneeId, columnMembers, assigneeLabel]);

  return (
    <div className="space-y-4">
      {!embedded && (
        /* Barre d'action collante : titre + type à gauche, validation à droite. Reste visible
           pendant le défilement de la grille (Eric 2026-11-03 : le bouton « Planifier » en pied
           de fiche était hors de vue, on quittait la fiche sans poser le RDV). */
        <div className="sticky top-0 z-30 bg-white rounded-lg border border-secondary-200 shadow-sm px-3 py-2 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-secondary-900 flex items-center gap-2">
              <CalendarCheck className="w-5 h-5 text-blue-600 shrink-0" />
              Planifier le RDV
            </h3>
            <div className="flex items-center gap-2 text-xs text-secondary-600 mt-0.5 min-w-0">
              <span className="font-medium">{appointmentTypeLabel}</span>
              <span className="text-secondary-300">•</span>
              <User className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="text-secondary-500 truncate">{assigneeDisplay}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isLoading || assignedSlots.length === 0}
              className="px-4 py-2 bg-primary-600 text-white text-sm font-medium rounded-lg
                         hover:bg-primary-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed
                         flex items-center gap-2 min-h-[40px]"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Planification...
                </>
              ) : (
                <>
                  <CalendarCheck className="w-4 h-4" />
                  Planifier {assignedSlots.length || ''} créneau{assignedSlots.length > 1 ? 'x' : ''}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={isLoading}
              title="Annuler"
              className="p-2 rounded-lg hover:bg-secondary-100 transition-colors disabled:opacity-50"
            >
              <X className="w-4 h-4 text-secondary-500" />
            </button>
          </div>
        </div>
      )}

      <div className={sideBySide
        ? `space-y-4 lg:space-y-0 lg:grid ${grilleColonnes} lg:gap-4 lg:items-start`
        : 'space-y-4'}
      >
      <div className="space-y-1">
      {/* Grille jour × colonnes par membre */}
      <DayResourceGrid
        date={selectedDate}
        onDateChange={setSelectedDate}
        members={columnMembers}
        dayAppointments={dayAppointments}
        draftSlots={draftSlots}
        onPlaceSlot={handlePlaceSlot}
        fixedDuration={fixedDuration}
        fullDayClick={fullDayClick}
        onToggleDay={handleToggleDay}
        onMemberClick={onApercuChange ? basculerComparaison : null}
        onMoveAppointment={allowMoveExisting ? handleMoveAppointment : null}
        selectedMemberId={comparaison}
      />

      {/* « Qui prend ce RDV ? » — filet quand le sélecteur d'un créneau a été vidé */}
      <AssignSlotModal
        open={!!assignPromptSlot}
        slot={assignPromptSlot}
        members={columnMembers}
        single={commercialMode}
        assigneeLabel={assigneeLabel}
        onAssign={handleAssignPrompt}
        onCancel={handleAssignCancel}
      />
      {fixedDuration ? (
        <p className="text-xs text-secondary-500 mt-1">
          {dureeImposee(appointmentTypeValue)
            ? `${appointmentTypeLabel} : ${formatDureeHeures(fixedDuration)} — un clic pose le rendez-vous entier.`
            : `Bloc contrat : ${formatDureeHeures(fixedDuration)} au barème — un clic pose le rendez-vous entier.`}
        </p>
      ) : null}
      </div>

      {/* Client d'abord (à côté de la grille), puis type et créneaux */}
      {sideBySide && sidePanelClient && <div className="space-y-4">{sidePanelClient}</div>}

      <div className="space-y-4">
      {sideBySide && sidePanel}
      {/* Liste des créneaux empilés (sélecteur par créneau masqué en mode commercial :
          l'assignation est celle de la carte, pas choisie ici). */}
      <SlotDraftList
        slots={draftSlots}
        members={columnMembers}
        conflictsBySlot={conflictsBySlot}
        onRemoveSlot={handleRemoveSlot}
        onToggleTech={handleToggleTech}
        assigneeLabel={assigneeLabel}
        showTechSelect={!commercialMode}
        expectedTeamSize={expectedTeamSize}
        expectedDays={expectedDays}
        emptyHint={fullDayClick ? 'Cliquez sur une personne ci-dessus pour lui poser la journée.' : undefined}
      />

      {/* Commande incomplète (personnes × jours) : avertissement, pas de blocage */}
      {!commande.complete && draftSlots.length > 0 && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {commande.message} — vous pouvez planifier quand même et compléter plus tard.
        </p>
      )}

      {!embedded && (
        <>
          {/* Objet */}
          <div>
            <label className="block text-sm font-medium text-secondary-700 mb-1 flex items-center gap-1">
              <FileText className="w-3.5 h-3.5" />
              Objet
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Objet du RDV"
              className="w-full px-3 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>

          {/* Notes internes */}
          <div>
            <label className="block text-sm font-medium text-secondary-700 mb-1">Notes internes (optionnel)</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes pour l'équipe..."
              rows={2}
              className="w-full px-3 py-2 border border-secondary-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 resize-none"
            />
          </div>
        </>
      )}

      {/* Compteur de conflits global */}
      {totalConflicts > 0 && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {totalConflicts} conflit(s) de disponibilité détecté(s) — la planification reste possible.
        </p>
      )}
      {/* Écran étroit : la carte reste sous les créneaux ; large : sa propre colonne à droite */}
      {sideBySide && sidePanelCarte && (
        <div className={sidePanelClient ? 'min-[1800px]:hidden' : '2xl:hidden'}>{sidePanelCarte}</div>
      )}
      </div>
      {/* Parcours (itinéraire + carte) : colonne de droite quand l'écran est assez large — la
          fenêtre s'élargit ; sinon sous la grille. Placement explicite par point de rupture. */}
      {sideBySide && sidePanelBas && (
        <div className={sidePanelClient
          ? 'lg:col-start-1 lg:row-start-2 lg:pt-3 2xl:col-start-auto 2xl:row-start-auto 2xl:pt-0'
          : 'lg:col-start-1 lg:row-start-2 lg:pt-3 xl:col-start-auto xl:row-start-auto xl:pt-0'}
        >
          {sidePanelBas}
        </div>
      )}
      {sideBySide && sidePanelCarte && (
        <div className={sidePanelClient ? 'hidden min-[1800px]:block min-[1800px]:sticky min-[1800px]:top-0' : 'hidden 2xl:block 2xl:sticky 2xl:top-0'}>
          {sidePanelCarte}
        </div>
      )}
      </div>

      {/* En embedded, le host confirme ; en mode autonome la barre collante du haut porte
          « Planifier » et la fermeture. */}
    </div>
  );
}

export default SchedulingAssistant;
