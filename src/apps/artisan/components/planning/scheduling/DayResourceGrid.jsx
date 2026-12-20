/**
 * DayResourceGrid.jsx - Majord'home Artisan
 * ============================================================================
 * Vue JOUR avec une colonne PAR MEMBRE (technicien ou commercial).
 * Évolution CSS-grid de MiniWeekCalendar (PAS de FullCalendar) :
 *  - bande semaine en tête (Lun-Ven) pour choisir le jour
 *  - 1 colonne par membre ; blocs occupés filtrés par technician_ids
 *  - hors-horaire grisé via default_availability (memberWorkingHoursForDate)
 *  - blocs "draft" (créneaux en cours) rendus distinctement (bleu plein)
 *  - clic-glisser dans une colonne → onPlaceSlot (durée par drag)
 *  - conflit (tech déjà pris au même horaire) = surbrillance ambre NON bloquante
 *
 * @version 1.0.0 - Bloc B stage 2 (assistant créneaux)
 * ============================================================================
 */

import { tailleCourante, px } from '@/lib/echelleEcran';
import { useState, useMemo, useCallback, useEffect } from 'react';
import { ChevronLeft, ChevronRight, AlertTriangle, CalendarDays, Check } from 'lucide-react';
import { getAppointmentTypeConfig } from '@services/appointments.service';
import { peutDeplacer } from '@/lib/deplacementRdv';
import { formatDateForInput } from '@/lib/utils';
import { formatDuree } from '@/lib/dureeFr';
import { findMemberConflicts, memberWorkingHoursForDate, timeToMinutes } from '@/lib/scheduleConflicts';

// ============================================================================
// CONSTANTES
// ============================================================================

/** Heures affichées : 07h-19h (même range que Planning.jsx / MiniWeekCalendar) */
const START_HOUR = 7;
const END_HOUR = 19;
const SLOT_MINUTES = 30;
const TOTAL_SLOTS = (END_HOUR - START_HOUR) * (60 / SLOT_MINUTES); // 24 créneaux
const SLOT_HEIGHT = 20; // px par créneau de 30 min

const WEEK_DAY_LABELS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven'];
const WEEK_DAYS_COUNT = 5;

// ============================================================================
// HELPERS
// ============================================================================

const formatDate = formatDateForInput;

/** Lundi de la semaine d'une date donnée. */
function getMonday(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** HH:MM -> index de créneau (0-based, peut être < 0 si avant START_HOUR). */
function timeToSlotIndex(timeStr) {
  if (!timeStr) return -1;
  const [h, m] = timeStr.split(':').map(Number);
  return Math.floor((h * 60 + m - START_HOUR * 60) / SLOT_MINUTES);
}

/** index de créneau -> HH:MM. */
function slotIndexToTime(index) {
  const totalMin = START_HOUR * 60 + index * SLOT_MINUTES;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Libellé long du jour : "Mardi 9 juin". */
function formatDayLabel(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const label = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Libellé mois + année : "Juin 2026". */
function formatMonthLabel(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  const label = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

// ============================================================================
// COMPOSANT
// ============================================================================

/**
 * @param {Object} props
 * @param {string} props.date - Jour affiché (YYYY-MM-DD)
 * @param {Function} props.onDateChange - (newDate: string) => void
 * @param {Array} props.members - [{ id, display_name, calendar_color, default_availability }]
 * @param {Array} props.dayAppointments - RDV du jour (chacun avec technician_ids)
 * @param {Array} props.draftSlots - créneaux en cours [{ id, date, startTime, endTime, technicianIds }]
 * @param {Function} props.onPlaceSlot - ({ memberId, date, startTime, endTime, duration }) => void
 * @param {number|null} [props.fixedDuration] - « bloc contrat » (spec 2026-09-12, R5) :
 *   quand la durée est connue (temps contrat d'un entretien), un CLIC pose le bloc
 *   entier à cette durée — plus d'étirement « à peu près ». null = étirement libre.
 * @param {boolean} [props.fullDayClick] - « journée entière » (installation, congés —
 *   Eric, 2026-09-30 : « je clique sur les intervenants pour choisir la journée ») :
 *   un clic sur le prénom en tête de colonne, ou un clic simple dans la colonne, pose
 *   ou retire la personne sur SA journée de travail (default_availability ; sans
 *   horaire déclaré : 08:00–18:00). Le cliquer-glisser reste possible pour une
 *   partie de journée.
 * @param {Function} [props.onToggleDay] - ({ memberId, date, startTime, endTime, duration }) => void
 *
 * Pas de colonne « À assigner » : poser un créneau, c'est le poser dans la colonne
 * de quelqu'un (Eric, 2026-09-17 : « on décide sur l'instant », pas de planning
 * sans personne). La colonne virtuelle du 16/09 a été retirée.
 */
export function DayResourceGrid({
  date,
  onDateChange,
  members = [],
  dayAppointments = [],
  draftSlots = [],
  onPlaceSlot,
  fixedDuration = null,
  fullDayClick = false,
  onToggleDay,
  // Clic sur le prénom (hors journée entière) : aperçu de la tournée du jour de la personne
  onMemberClick = null,
  selectedMemberId = null,
  // Glisser un RDV existant (heure, ou autre colonne = autre personne) : ({ apt, fromMemberId,
  // toMemberId, date, startTime, endTime, duration }) => void. Absent = RDV existants fixes.
  onMoveAppointment = null,
}) {
  const todayStr = formatDate(new Date());
  // État du drag : { memberId, startIndex, currentIndex }
  const [dragState, setDragState] = useState(null);
  // RDV existant en cours de glissement : { apt, fromMemberId, slotCount, prise, toMemberId, toStartIdx }
  const [moveState, setMoveState] = useState(null);

  // --- Bande semaine (Lun-Ven) ---
  const monday = useMemo(() => getMonday(date ? new Date(date + 'T00:00:00') : new Date()), [date]);
  const weekDays = useMemo(() => {
    const result = [];
    for (let i = 0; i < WEEK_DAYS_COUNT; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const ds = formatDate(d);
      result.push({ date: ds, dayNum: d.getDate(), label: WEEK_DAY_LABELS[i], isToday: ds === todayStr });
    }
    return result;
  }, [monday, todayStr]);

  // --- Labels horaires ---
  const slotLabels = useMemo(() => {
    const labels = [];
    for (let i = 0; i < TOTAL_SLOTS; i++) {
      labels.push({ index: i, time: slotIndexToTime(i), label: i % 2 === 0 ? slotIndexToTime(i) : '' });
    }
    return labels;
  }, []);

  // --- Blocs occupés par membre (avec index de début + nb de créneaux) ---
  // Map<memberId, Array<{ startIdx, slotCount, color, subject }>>
  // Un RDV occupe la colonne d'un membre s'il l'implique comme technicien
  // (technician_ids) OU comme commercial assigné (assigned_commercial_id) —
  // prédicat unifié pour supporter les colonnes tech ET commercial.
  const blocksByMember = useMemo(() => {
    const map = new Map();
    members.forEach((m) => map.set(m.id, []));
    (dayAppointments || []).forEach((apt) => {
      if (apt.scheduled_date !== date) return;
      if (apt.status === 'cancelled' || apt.status === 'no_show') return;
      const startIdx = timeToSlotIndex(apt.scheduled_start);
      if (startIdx < 0 || startIdx >= TOTAL_SLOTS) return;
      const duration = apt.duration_minutes || 60;
      const slotCount = Math.max(1, Math.ceil(duration / SLOT_MINUTES));
      const cfg = getAppointmentTypeConfig(apt.appointment_type);
      members.forEach((m) => {
        const involved =
          (apt.technician_ids || []).includes(m.id) || apt.assigned_commercial_id === m.id;
        if (!involved) return;
        map.get(m.id).push({
          startIdx,
          slotCount,
          // Couleur de la personne de la colonne, comme au planning (le violet est réservé à « facturé »).
          color: m.calendar_color || '#94A3B8',
          label: apt.subject || cfg.label,
          apt,
        });
      });
    });
    return map;
  }, [members, dayAppointments, date]);

  // --- Blocs draft par membre (créneaux en construction du jour courant) ---
  // Map<memberId, Array<{ startIdx, slotCount, conflict }>>
  const draftsByMember = useMemo(() => {
    const map = new Map();
    members.forEach((m) => map.set(m.id, []));
    (draftSlots || []).forEach((slot) => {
      if (slot.date !== date) return;
      const startIdx = timeToSlotIndex(slot.startTime);
      if (startIdx < 0 || startIdx >= TOTAL_SLOTS) return;
      const sMin = timeToMinutes(slot.startTime);
      const eMin = timeToMinutes(slot.endTime) ?? (sMin + (slot.duration || SLOT_MINUTES));
      const slotCount = Math.max(1, Math.ceil((eMin - sMin) / SLOT_MINUTES));
      const endTime = slot.endTime || slotIndexToTime(startIdx + slotCount);
      (slot.technicianIds || []).forEach((tid) => {
        if (!map.has(tid)) return;
        const conflict = findMemberConflicts(
          { date: slot.date, startTime: slot.startTime, endTime },
          tid,
          dayAppointments,
        ).length > 0;
        map.get(tid).push({ startIdx, slotCount, conflict });
      });
    });
    return map;
  }, [members, draftSlots, date, dayAppointments]);

  // --- Plage de travail (off-hours) par membre ---
  const hoursByMember = useMemo(() => {
    const map = new Map();
    members.forEach((m) => map.set(m.id, memberWorkingHoursForDate(m, date)));
    return map;
  }, [members, date]);

  const isOffHour = useCallback((memberId, slotIndex) => {
    const hours = hoursByMember.get(memberId);
    if (!hours) return true; // jour off complet
    const slotStartMin = START_HOUR * 60 + slotIndex * SLOT_MINUTES;
    return slotStartMin < timeToMinutes(hours.start) || slotStartMin >= timeToMinutes(hours.end);
  }, [hoursByMember]);

  // Un créneau est-il occupé ? Il reste posable (chevauchement voulu sur une journée pleine,
  // Eric 2026-12-12) : le RDV existant laisse une bande libre à droite de sa colonne, et le
  // créneau posé dessus s'affiche en ambre (« Conflit »).
  const isOccupied = useCallback((memberId, slotIndex) => {
    const blocks = blocksByMember.get(memberId) || [];
    return blocks.some((b) => slotIndex >= b.startIdx && slotIndex < b.startIdx + b.slotCount);
  }, [blocksByMember]);

  // --- Navigation jour (saute les week-ends : semaine Lun-Ven) ---
  const shiftDay = useCallback((delta) => {
    const d = new Date(date + 'T00:00:00');
    d.setDate(d.getDate() + delta);
    // Si on tombe sur un week-end, continuer dans le sens du déplacement
    // jusqu'au prochain jour ouvré (vendredi en arrière, lundi en avant).
    while (d.getDay() === 0 || d.getDay() === 6) {
      d.setDate(d.getDate() + (delta >= 0 ? 1 : -1));
    }
    onDateChange(formatDate(d));
  }, [date, onDateChange]);

  const goToToday = useCallback(() => {
    const d = new Date();
    const dow = d.getDay();
    if (dow === 6) d.setDate(d.getDate() + 2); // samedi → lundi
    else if (dow === 0) d.setDate(d.getDate() + 1); // dimanche → lundi
    onDateChange(formatDate(d));
  }, [onDateChange]);

  // --- Drag handlers (par colonne membre) ---
  const handleSlotMouseDown = useCallback((e, memberId, slotIndex) => {
    e.preventDefault();
    if (fixedDuration) {
      // Bloc contrat : la fin suit la durée, le clic ne pose que le début. Un
      // bloc qui sortirait de la grille n'est pas posé ; un chevauchement l'est.
      const numSlots = Math.max(1, Math.ceil(fixedDuration / SLOT_MINUTES));
      if (slotIndex + numSlots > TOTAL_SLOTS) return;
      const startTime = slotIndexToTime(slotIndex);
      const finMin = START_HOUR * 60 + slotIndex * SLOT_MINUTES + fixedDuration;
      const endTime = `${String(Math.floor(finMin / 60)).padStart(2, '0')}:${String(finMin % 60).padStart(2, '0')}`;
      onPlaceSlot?.({ memberId, date, startTime, endTime, duration: fixedDuration });
      return;
    }
    setDragState({ memberId, startIndex: slotIndex, currentIndex: slotIndex });
  }, [fixedDuration, date, onPlaceSlot]);

  // --- Glisser un RDV existant ---
  const handleBlockMouseDown = useCallback((e, memberId, block) => {
    e.preventDefault();
    e.stopPropagation();
    // Créneau attrapé dans le bloc : le bloc suit le pointeur depuis ce point
    const prise = Math.max(0, Math.min(block.slotCount - 1, Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / (SLOT_HEIGHT * tailleCourante()))));
    setMoveState({ apt: block.apt, fromMemberId: memberId, slotCount: block.slotCount, prise, toMemberId: memberId, toStartIdx: block.startIdx });
  }, []);

  const handleSlotMouseEnter = useCallback((memberId, slotIndex) => {
    if (moveState) {
      const toStartIdx = Math.max(0, Math.min(TOTAL_SLOTS - moveState.slotCount, slotIndex - moveState.prise));
      if (memberId !== moveState.toMemberId || toStartIdx !== moveState.toStartIdx) {
        setMoveState((prev) => ({ ...prev, toMemberId: memberId, toStartIdx }));
      }
      return;
    }
    if (!dragState) return;
    if (memberId !== dragState.memberId) return; // même colonne uniquement
    if (slotIndex <= dragState.startIndex) return; // vers le bas uniquement
    setDragState((prev) => ({ ...prev, currentIndex: slotIndex }));
  }, [dragState, moveState]);

  // Journée entière d'une personne (fullDayClick) : ses horaires du jour, ou 08:00–18:00
  // à défaut (même repli que memberWorkingHoursForDate pour un jour sans réglage).
  const toggleDay = useCallback((memberId) => {
    const hours = hoursByMember.get(memberId) || { start: '08:00', end: '18:00' };
    const duration = timeToMinutes(hours.end) - timeToMinutes(hours.start);
    onToggleDay?.({ memberId, date, startTime: hours.start, endTime: hours.end, duration });
  }, [hoursByMember, date, onToggleDay]);

  const handleDragEnd = useCallback(() => {
    if (!dragState) return;
    // Clic simple (pas d'étirement) en mode journée entière = la journée de la personne.
    if (fullDayClick && dragState.currentIndex === dragState.startIndex) {
      toggleDay(dragState.memberId);
      setDragState(null);
      return;
    }
    const numSlots = dragState.currentIndex - dragState.startIndex + 1;
    const duration = numSlots * SLOT_MINUTES;
    const startTime = slotIndexToTime(dragState.startIndex);
    const endTime = slotIndexToTime(dragState.currentIndex + 1);
    onPlaceSlot?.({ memberId: dragState.memberId, date, startTime, endTime, duration });
    setDragState(null);
  }, [dragState, date, onPlaceSlot, fullDayClick, toggleDay]);

  // Listener global mouseup (finalise même hors grille). C'est le SEUL point de fin :
  // un second `onMouseUp` sur la cellule pouvait rejouer la fin du même événement
  // (React puis window, `dragState` pas encore remis à null) — sans conséquence pour
  // un créneau fusionné, fatal pour une bascule de journée (posée puis retirée).
  useEffect(() => {
    if (!dragState) return;
    const onGlobalMouseUp = () => handleDragEnd();
    window.addEventListener('mouseup', onGlobalMouseUp);
    return () => window.removeEventListener('mouseup', onGlobalMouseUp);
  }, [dragState, handleDragEnd]);

  // Fin du glissement d'un RDV existant (relâché n'importe où) : au host d'enregistrer
  useEffect(() => {
    if (!moveState) return;
    const fin = () => {
      const m = moveState;
      setMoveState(null);
      const origine = timeToSlotIndex(m.apt.scheduled_start);
      if (m.toMemberId === m.fromMemberId && m.toStartIdx === origine) return; // rien bougé
      const duration = m.apt.duration_minutes || m.slotCount * SLOT_MINUTES;
      const debutMin = START_HOUR * 60 + m.toStartIdx * SLOT_MINUTES;
      const finMin = debutMin + duration;
      const hm = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
      onMoveAppointment?.({
        apt: m.apt, fromMemberId: m.fromMemberId, toMemberId: m.toMemberId,
        date, startTime: hm(debutMin), endTime: hm(finMin), duration,
      });
    };
    window.addEventListener('mouseup', fin);
    return () => window.removeEventListener('mouseup', fin);
  }, [moveState, onMoveAppointment, date]);

  // Plancher bas (56 px) : toutes les colonnes doivent TENIR dans le panneau EventModal
  // (max-w-2xl → 622 px utiles, soit 10 colonnes). Avec 96 px, « Autre » (tous les
  // membres) débordait à droite et la barre de défilement, 24 lignes plus bas, était
  // invisible : Philippe et Mohammed n'étaient pas atteignables (2026-09-16).
  const gridTemplateColumns = `40px repeat(${Math.max(members.length, 1)}, minmax(56px, 1fr))`;

  // Sélecteur de date : navigation directe vers une période lointaine.
  // Week-end choisi → snap au lundi suivant (grille Lun-Ven).
  const handlePickDate = useCallback((value) => {
    if (!value) return;
    const d = new Date(value + 'T00:00:00');
    if (d.getDay() === 6) d.setDate(d.getDate() + 2);
    else if (d.getDay() === 0) d.setDate(d.getDate() + 1);
    onDateChange(formatDate(d));
  }, [onDateChange]);

  return (
    <div className="border border-secondary-200 rounded-lg overflow-hidden bg-white">
      {/* Bande semaine + navigation jour */}
      <div className="flex items-center justify-between px-2 py-2 bg-secondary-50 border-b gap-1">
        {/* Mois affiché en évidence (repère de période) */}
        <span className="text-sm font-bold text-secondary-900 shrink-0 pl-1 whitespace-nowrap">
          {formatMonthLabel(date)}
        </span>
        <button
          type="button"
          onClick={() => shiftDay(-1)}
          className="p-1 rounded hover:bg-secondary-200 transition-colors shrink-0"
          title="Jour précédent"
        >
          <ChevronLeft className="w-4 h-4 text-secondary-600" />
        </button>

        <div className="flex items-center gap-1 flex-1 justify-center">
          {weekDays.map((d) => (
            <button
              key={d.date}
              type="button"
              onClick={() => onDateChange(d.date)}
              className={`flex flex-col items-center px-1.5 py-1 rounded-lg transition-colors min-w-[36px] ${
                d.date === date
                  ? 'bg-primary-600 text-white'
                  : d.isToday
                  ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                  : 'text-secondary-600 hover:bg-secondary-200'
              }`}
            >
              <span className="text-[10px] leading-none">{d.label}</span>
              <span className="text-sm font-semibold leading-tight">{d.dayNum}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={goToToday}
            className="text-xs text-blue-600 hover:text-blue-800 px-1.5 py-1"
          >
            Auj.
          </button>
          {/* Sélecteur de date — saut direct vers une période lointaine */}
          <label
            className="relative p-1 rounded hover:bg-secondary-200 transition-colors cursor-pointer shrink-0"
            title="Aller à une date"
          >
            <CalendarDays className="w-4 h-4 text-secondary-600" />
            <input
              type="date"
              value={date || ''}
              onChange={(e) => handlePickDate(e.target.value)}
              // Le champ est invisible : sans showPicker, un clic sur l'icône n'ouvrait pas le calendrier dans Chrome.
              onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* navigateur sans showPicker */ } }}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              tabIndex={-1}
            />
          </label>
          <button
            type="button"
            onClick={() => shiftDay(1)}
            className="p-1 rounded hover:bg-secondary-200 transition-colors"
            title="Jour suivant"
          >
            <ChevronRight className="w-4 h-4 text-secondary-600" />
          </button>
        </div>
      </div>

      {/* Libellé du jour sélectionné */}
      <div className="px-3 py-1.5 bg-white border-b text-xs font-medium text-secondary-700 capitalize">
        {date ? formatDayLabel(date) : '—'}
      </div>

      {/* Consigne de pose, là où l'on regarde avant de cliquer (brief UX du 2026-12-16) */}
      {members.length > 0 && (
        <p className="px-3 py-2 bg-white border-b text-body-sm text-secondary-700">
          {fullDayClick
            ? 'Cliquez sur une personne pour poser sa journée, ou glissez dans sa colonne pour une partie de journée.'
            : fixedDuration
              ? `Cliquez dans la colonne d’une personne, à l’heure du début : le créneau de ${formatDuree(fixedDuration)} est posé.`
              : 'Cliquez et glissez vers le bas dans la colonne d’une personne pour poser le créneau.'}
          {onMoveAppointment && ' Glissez un RDV existant pour le déplacer.'}
        </p>
      )}

      {members.length === 0 ? (
        <div className="px-3 py-8 text-center text-sm text-secondary-400">Aucun membre assignable</div>
      ) : (
        <div className="overflow-x-auto">
          <div className={`grid ${dragState ? 'select-none' : ''}`} style={{ gridTemplateColumns }}>
            {/* Header colonnes membres */}
            <div className="border-b border-r bg-secondary-50" />
            {members.map((m) => {
              const posee = fullDayClick && (draftsByMember.get(m.id) || []).length > 0;
              const entete = (
                <>
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: m.calendar_color || '#6B7280' }}
                  />
                  {/* Prénom seul (colonnes étroites) — même convention que les chips du planning ; nom complet en `title` */}
                  <span className="text-xs font-medium text-secondary-700 truncate">
                    {(m.display_name || '').trim().split(' ')[0] || m.display_name}
                  </span>
                  {posee && <Check className="w-3 h-3 text-blue-600 shrink-0" />}
                </>
              );
              // Journée entière : le prénom est un bouton qui pose / retire la journée de la personne.
              return fullDayClick ? (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleDay(m.id)}
                  className={`border-b border-r px-1 py-1.5 text-center transition-colors hover:bg-blue-50 ${posee ? 'bg-blue-50' : 'bg-secondary-50'}`}
                  title={`${posee ? 'Retirer' : 'Poser'} la journée de ${m.display_name}`}
                >
                  <div className="flex items-center justify-center gap-1">{entete}</div>
                </button>
              ) : onMemberClick ? (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onMemberClick(m.id)}
                  aria-pressed={[].concat(selectedMemberId).includes(m.id)}
                  className={`border-b border-r px-1 py-1.5 text-center transition-colors hover:bg-blue-50 ${[].concat(selectedMemberId).includes(m.id) ? 'bg-blue-50 ring-1 ring-inset ring-blue-300' : 'bg-secondary-50'}`}
                  title={`Comparer la tournée de ${m.display_name} (re-cliquer pour retirer)`}
                >
                  <div className="flex items-center justify-center gap-1">{entete}</div>
                </button>
              ) : (
                <div key={m.id} className="border-b border-r bg-secondary-50 px-1 py-1.5 text-center" title={m.display_name}>
                  <div className="flex items-center justify-center gap-1">{entete}</div>
                </div>
              );
            })}

            {/* Lignes de créneaux */}
            {slotLabels.map((slot) => (
              <div key={`row-${slot.index}`} className="contents">
                {/* Label heure */}
                <div
                  className="border-r border-b px-1 flex items-start justify-end"
                  style={{ height: px(SLOT_HEIGHT) }}
                >
                  {/* Libellé SOUS le trait, dans sa ligne (comme le Planning) : remonté à cheval
                      sur le trait, il était barré et un RDV de 8 h semblait entre deux lignes. */}
                  <span className="text-[10px] leading-none pt-0.5 text-secondary-400 select-none">{slot.label}</span>
                </div>

                {/* Cellules par membre */}
                {members.map((m) => {
                  const off = isOffHour(m.id, slot.index);
                  const occupied = isOccupied(m.id, slot.index);
                  const inDrag = dragState
                    && dragState.memberId === m.id
                    && slot.index >= dragState.startIndex
                    && slot.index <= dragState.currentIndex;

                  // Bloc occupé démarrant sur ce créneau
                  const busyBlock = (blocksByMember.get(m.id) || []).find((b) => b.startIdx === slot.index);
                  const deplacable = onMoveAppointment && busyBlock ? peutDeplacer(busyBlock.apt) : null;
                  const enMouvement = moveState && busyBlock && moveState.apt.id === busyBlock.apt.id;
                  const fantome = moveState && moveState.toMemberId === m.id && moveState.toStartIdx === slot.index;
                  // Bloc draft démarrant sur ce créneau
                  const draftBlock = (draftsByMember.get(m.id) || []).find((b) => b.startIdx === slot.index);

                  let cellClass = 'group border-b border-r relative transition-colors';
                  if (inDrag) cellClass += ' bg-blue-200 cursor-row-resize';
                  else if (occupied) cellClass += ' hover:bg-amber-100 cursor-pointer';
                  else if (off) cellClass += ' bg-secondary-100 hover:bg-blue-50/60 cursor-pointer';
                  else cellClass += ' hover:bg-blue-50 cursor-pointer';

                  return (
                    <div
                      key={`${m.id}-${slot.index}`}
                      onMouseDown={(e) => handleSlotMouseDown(e, m.id, slot.index)}
                      onMouseEnter={() => handleSlotMouseEnter(m.id, slot.index)}
                      className={cellClass}
                      title={occupied ? `${slot.time} · poser en chevauchement` : undefined}
                      style={{ height: px(SLOT_HEIGHT) }}
                    >
                      {/* Heure survolée écrite DANS la case : l'infobulle native s'affichait sous
                          le pointeur, une demi-heure plus bas (« 8 h 00 tombe sur 8 h 30 », 2026-10-31). */}
                      {!occupied && !inDrag && !moveState && (
                        <span className="pointer-events-none absolute inset-0 hidden items-center pl-1 text-[9px] leading-none text-blue-600 group-hover:flex">
                          {slot.time}{off ? ' · hors horaires' : ''}
                        </span>
                      )}
                      {/* Bloc occupé (rendu sur la cellule de début, hauteur = nb créneaux) */}
                      {busyBlock && (
                        <div
                          onMouseDown={deplacable?.ok ? (e) => handleBlockMouseDown(e, m.id, busyBlock) : undefined}
                          title={deplacable
                            ? (deplacable.ok ? 'Glisser pour déplacer ce RDV (heure, ou vers une autre personne)' : `${deplacable.raison} : se déplace depuis le planning`)
                            : undefined}
                          // Bande libre à droite : la case reste cliquable sous un RDV (chevauchement).
                          className={`absolute left-0.5 right-3 top-0.5 rounded-sm px-1 overflow-hidden z-10 ${
                            deplacable?.ok ? 'cursor-grab active:cursor-grabbing hover:ring-2 hover:ring-blue-400' : 'pointer-events-none'
                          } ${enMouvement ? 'opacity-30' : 'opacity-80'} ${moveState ? 'pointer-events-none' : ''}`}
                          style={{
                            height: px(busyBlock.slotCount * SLOT_HEIGHT - 4),
                            backgroundColor: busyBlock.color,
                          }}
                        >
                          <span className="text-[9px] text-white font-medium leading-tight line-clamp-2">
                            {busyBlock.label}
                          </span>
                        </div>
                      )}

                      {/* Fantôme du RDV en cours de glissement, à sa future place */}
                      {fantome && (
                        <div
                          className="absolute inset-x-0.5 top-0.5 rounded-sm px-1 overflow-hidden pointer-events-none z-30 border-2 border-dashed border-blue-600 bg-blue-100/80"
                          style={{ height: px(moveState.slotCount * SLOT_HEIGHT - 4) }}
                        >
                          <span className="text-[9px] font-semibold text-blue-800 leading-tight line-clamp-2">
                            {slotIndexToTime(moveState.toStartIdx)} · {moveState.apt.subject || 'RDV'}
                          </span>
                        </div>
                      )}

                      {/* Bloc draft (bleu plein, ambre si conflit) */}
                      {draftBlock && (
                        <div
                          className={`absolute inset-x-0.5 top-0.5 rounded-sm px-1 flex items-center gap-0.5 pointer-events-none z-20 border ${
                            draftBlock.conflict
                              ? 'bg-amber-400 border-amber-600'
                              : 'bg-blue-500 border-blue-700'
                          }`}
                          style={{ height: px(draftBlock.slotCount * SLOT_HEIGHT - 4) }}
                        >
                          {draftBlock.conflict && <AlertTriangle className="w-2.5 h-2.5 text-amber-900 shrink-0" />}
                          <span className={`text-[9px] font-semibold leading-tight ${draftBlock.conflict ? 'text-amber-900' : 'text-white'}`}>
                            {slotIndexToTime(draftBlock.startIdx)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Légende */}
      <div className="px-3 py-1.5 bg-secondary-50 border-t flex items-center gap-3 text-[10px] text-secondary-500 flex-wrap">
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 bg-blue-500 rounded-sm" />
          Créneau à planifier
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 bg-secondary-300 rounded-sm opacity-70" />
          Occupé
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 bg-amber-400 rounded-sm" />
          Chevauchement (bande à droite d’un RDV)
        </span>
      </div>
    </div>
  );
}

export default DayResourceGrid;
