/**
 * planningEvents.js — Helpers PURS du calendrier planning.
 * AUCUN import React/Supabase (node-testable via scripts/planning-events.test.mjs).
 *
 * - Buckets de type (commercial / intervention / autre)
 * - Unification d'identité humaine par profile_key (= team_members.user_id =
 *   commercials.profile_id) pour dédoublonner les personnes présentes dans les
 *   deux tables (Philippe, Michel).
 * - Résolution de la couleur d'un RDV par personne, override violet si facturé.
 * - Prédicats de filtre (bucket + équipe).
 */

import { souplesseEffective } from './souplesse.js';
import { toleranceDe } from './tournee/arrets.js';

export const COMMERCIAL_TYPES = ['rdv_agency', 'rdv_technical', 'rdv_closing'];
export const TECHNICIAN_TYPES = ['installation', 'maintenance', 'service'];
// RDV R1 (visite technique sur place ou en agence).
const VT_R1_TYPES = ['rdv_technical', 'rdv_agency'];
// Pas de pose d'un R1 sans numéro du client.
export const PHONE_REQUIRED_TYPES = VT_R1_TYPES;
// Une visite technique se pose en bloc d'une heure, comme un entretien prend la durée
// du barème (Eric, 2026-10-10 : « quand on pose une VT, on pose des RDV de 1 h »).
// Un clic dans l'assistant pose le bloc entier ; le RDV reste ajustable ensuite.
export const VT_DURATION_MINUTES = 60;

/**
 * Durée imposée à la pose selon le type de RDV.
 * @param {string} appointmentType
 * @returns {number|null} minutes, ou null = étirement libre dans l'assistant
 */
export function dureeImposee(appointmentType) {
  return VT_R1_TYPES.includes(appointmentType) ? VT_DURATION_MINUTES : null;
}

// Violet foncé — RDV facturé (override). Réservé : aucune personne ne doit l'avoir.
export const INVOICED_EVENT_COLOR = '#6D28D9';
// Slate — personne sans couleur définie ou RDV sans assignation.
export const FALLBACK_PERSON_COLOR = '#94A3B8';

/** Bucket d'un RDV selon son type. 'other' = ni commercial ni intervention. */
export function appointmentKind(appointmentType) {
  if (COMMERCIAL_TYPES.includes(appointmentType)) return 'commercial';
  if (TECHNICIAN_TYPES.includes(appointmentType)) return 'intervention';
  return 'other';
}

/**
 * Maps de résolution couleur.
 * @param {Object} p
 * @param {Array}  p.members     team_members [{ id, user_id, calendar_color }]
 * @param {Array}  p.commercials [{ id, profile_id }]
 */
export function buildPersonColorMaps({ members = [], commercials = [] } = {}) {
  const colorByProfile = new Map();  // profile_key -> color
  const techProfileById = new Map(); // team_member.id -> profile_key
  const comProfileById = new Map();  // commercial.id -> profile_key
  for (const m of members) {
    if (!m?.user_id) continue;
    techProfileById.set(m.id, m.user_id);
    if (m.calendar_color) colorByProfile.set(m.user_id, m.calendar_color);
  }
  for (const c of commercials) {
    if (!c?.profile_id) continue;
    comProfileById.set(c.id, c.profile_id);
  }
  return { colorByProfile, techProfileById, comProfileById };
}

/**
 * Couleur d'un RDV : couleur du propriétaire, override violet si facturé.
 * @param {Object} appt { appointment_type, technician_ids[], assigned_commercial_id, target_invoiced }
 * @param {Object} maps issu de buildPersonColorMaps
 */
export function resolveAppointmentColor(appt, maps) {
  if (appt?.target_invoiced === true) return INVOICED_EVENT_COLOR;
  const profile = proprietaireDuRdv(appt, maps);
  return (profile && maps.colorByProfile.get(profile)) || FALLBACK_PERSON_COLOR;
}

/**
 * Personne (clé de profil) qui porte un RDV : celle dont il prend la couleur et le
 * couloir (planningCouloirs.js). null si personne n'est résolu.
 * @param {Object} appt { appointment_type, technician_ids[], assigned_commercial_id }
 * @param {Object} maps issu de buildPersonColorMaps
 * @returns {string|null}
 */
export function proprietaireDuRdv(appt, maps) {
  const { techProfileById, comProfileById } = maps;
  const techId = appt?.technician_ids?.[0];
  const techProfile = techId ? techProfileById.get(techId) : null;
  // assigned_commercial_id porte un commercials.id (VT prise depuis le pipeline) OU un
  // team_members.id (VT prise depuis le planning) : on résout dans les deux référentiels.
  const comId = appt?.assigned_commercial_id;
  const comProfile = comId ? (comProfileById.get(comId) || techProfileById.get(comId) || null) : null;
  // VT/agence : on préfère le commercial ; sinon (intervention/autre) le technicien.
  const preferCom = COMMERCIAL_TYPES.includes(appt?.appointment_type);
  return (preferCom ? (comProfile || techProfile) : (techProfile || comProfile)) || null;
}

/**
 * Décompose un RDV en blocs à rendre sur le calendrier (1 entrée = 1 bloc coloré).
 * - Intervention/Autre à ≥2 techniciens → 1 bloc PAR technicien (chacun sa couleur),
 *   restreint aux techniciens visibles si un filtre équipe est actif. C'est ce qui
 *   rend un RDV partagé (ex. Antoine + Ludovic) lisible côte à côte, comme 2 RDV séparés.
 *   Un RDV facturé se découpe de la même façon — un bloc violet par personne : le
 *   violet dit « facturé », le nombre de colonnes dit toujours qui y est (Eric,
 *   2026-09-30 : GOUIN, 3 jours à 2 techniciens, n'affichait qu'une colonne).
 * - Sinon (0-1 technicien, ou RDV commercial) → 1 bloc unique (couleur du propriétaire).
 * `idSuffix` rend l'event FullCalendar unique par bloc ; l'id réel du RDV reste dans
 * extendedProps (cf. toCalendarEvent) pour le drag/resize/clic.
 * `personne` = clé de profil de qui porte le bloc (son couloir dans la grille).
 * @returns {Array<{ color: string, idSuffix: (string|null), personne: (string|null) }>}
 */
export function expandAppointmentBlocks(appt, maps, selectedRecordIds) {
  const invoiced = appt?.target_invoiced === true;
  const techIds = appt?.technician_ids || [];
  const isCommercial = COMMERCIAL_TYPES.includes(appt?.appointment_type);
  if (!isCommercial && techIds.length >= 2) {
    const hasFilter = selectedRecordIds && selectedRecordIds.size > 0;
    const visible = hasFilter ? techIds.filter((id) => selectedRecordIds.has(id)) : techIds;
    const shown = visible.length ? visible : techIds;
    return shown.map((techId) => ({
      color: invoiced
        ? INVOICED_EVENT_COLOR
        : (maps.colorByProfile.get(maps.techProfileById.get(techId)) || FALLBACK_PERSON_COLOR),
      idSuffix: techId,
      personne: maps.techProfileById.get(techId) || null,
    }));
  }
  return [{ color: resolveAppointmentColor(appt, maps), idSuffix: null, personne: proprietaireDuRdv(appt, maps) }];
}

/**
 * Membre (team_members.id) qui porte un RDV commercial, quel que soit le référentiel
 * de l'id stocké : `assigned_commercial_id` vaut un commercials.id (VT prise depuis le
 * pipeline) ou un team_members.id (VT prise depuis le planning) — les deux tables sont
 * reliées par le profil (`commercials.profile_id` = `team_members.user_id`).
 * Un id stocké mais introuvable (membre désactivé) → null, sans repli : on n'affiche
 * jamais une autre personne que celle enregistrée.
 * Filet legacy : l'ancien sélecteur d'édition rangeait le commercial dans
 * `technician_ids` — repris s'il fait partie des membres assignables, seulement quand
 * rien n'est stocké.
 * @param {Object} p
 * @param {string|null} p.assignedCommercialId
 * @param {string[]}    [p.technicianIds]
 * @param {Array}       p.members       team_members assignables [{ id, user_id }]
 * @param {Array}       [p.commercials] [{ id, profile_id }]
 * @returns {string|null} team_members.id
 */
export function resolveCommercialMemberId({ assignedCommercialId, technicianIds = [], members = [], commercials = [] }) {
  if (assignedCommercialId) {
    if (members.some((m) => m.id === assignedCommercialId)) return assignedCommercialId;
    const profileId = commercials.find((c) => c.id === assignedCommercialId)?.profile_id;
    return (profileId && members.find((m) => m.user_id === profileId)?.id) || null;
  }
  return technicianIds.find((id) => members.some((m) => m.id === id)) || null;
}

/**
 * Commercial (commercials.id) à poser sur le lead d'un RDV commercial, ou null s'il n'y a rien à
 * poser. Le Dashboard et le Kanban lisent le commercial du LEAD : un lead né d'une visite posée
 * depuis le planning prend celui du RDV. Un lead qui a déjà son commercial le garde. L'id du RDV
 * vient des deux référentiels (cf. resolveCommercialMemberId) ; une personne sans fiche
 * commerciale ne peut pas porter un lead → null.
 * @param {Object} p
 * @param {{ assigned_user_id?: string|null }|null} p.lead
 * @param {{ appointment_type?: string, assigned_commercial_id?: string|null }} p.appointment
 * @param {Array} [p.members]     [{ id, user_id }]
 * @param {Array} [p.commercials] [{ id, profile_id }]
 * @returns {string|null} commercials.id
 */
export function commercialAPoserSurLead({ lead, appointment, members = [], commercials = [] }) {
  const id = appointment?.assigned_commercial_id;
  if (!lead || lead.assigned_user_id || !id || !COMMERCIAL_TYPES.includes(appointment.appointment_type)) return null;
  if (commercials.some((c) => c.id === id)) return id;
  const profileId = members.find((m) => m.id === id)?.user_id;
  return (profileId && commercials.find((c) => c.profile_id === profileId)?.id) || null;
}

/**
 * Liste équipe unifiée par humain (profile_key) : dédoublonne les personnes
 * présentes en tech ET commercial. recordIds = ids à matcher sur les RDV.
 * Couleur = celle du team_member (source unique) ; fallback sinon.
 * `kinds` = natures de RDV que la personne peut porter, même règle que la fenêtre
 * de RDV (rôle planning `technician` → interventions ; `commercial` / `admin`, ou
 * présence parmi les commerciaux → RDV commerciaux ; rôle absent → les deux).
 */
export function buildTeamList({ members = [], commercials = [] } = {}) {
  const byProfile = new Map();
  const ensure = (key, name) => {
    if (!byProfile.has(key)) {
      byProfile.set(key, {
        profileKey: key, displayName: name || 'Membre', color: FALLBACK_PERSON_COLOR,
        recordIds: [], isTech: false, isCommercial: false,
        kinds: { intervention: false, commercial: false },
      });
    }
    return byProfile.get(key);
  };
  for (const m of members) {
    if (!m?.user_id) continue;
    const h = ensure(m.user_id, m.display_name);
    h.recordIds.push(m.id);
    h.isTech = true;
    if (!m.role || m.role === 'technician') h.kinds.intervention = true;
    if (!m.role || m.role === 'commercial' || m.role === 'admin') h.kinds.commercial = true;
    if (m.calendar_color) h.color = m.calendar_color;
    if (m.display_name) h.displayName = m.display_name;
  }
  for (const c of commercials) {
    if (!c?.profile_id) continue;
    const h = ensure(c.profile_id, c.full_name);
    h.recordIds.push(c.id);
    h.isCommercial = true;
    h.kinds.commercial = true;
  }
  return Array.from(byProfile.values())
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'fr'));
}

/** RDV visible selon les toggles de bucket. 'other' toujours visible. */
export function matchesKindFilter(appt, kinds) {
  const k = appointmentKind(appt?.appointment_type);
  if (k === 'other') return true;
  if (k === 'commercial') return !!kinds?.commercial;
  return !!kinds?.intervention;
}

// ----------------------------------------------------------------------------
// Entonnoir des filtres : nature → personnes → type
// ----------------------------------------------------------------------------
const NATURES = ['intervention', 'commercial'];

/**
 * Ce que chaque étage de l'entonnoir peut proposer, compte tenu des étages du
 * dessus : la nature retient les personnes qui peuvent la porter, la nature et
 * les personnes choisies retiennent les types. Un type hors nature (congés,
 * autre) est toujours proposé : il vaut pour toute l'équipe.
 * @param {{ kinds?: {intervention?: boolean, commercial?: boolean}, memberProfileKeys?: string[] }} filters
 * @param {Array<{ profileKey: string, kinds?: {intervention?: boolean, commercial?: boolean} }>} teamList
 * @param {Array<{ value: string }>} types
 * @returns {{ personnes: Array, types: Array }}
 */
export function optionsEntonnoir(filters, teamList = [], types = []) {
  const natures = NATURES.filter((k) => filters?.kinds?.[k]);
  const personnes = teamList.filter((h) => natures.some((k) => h.kinds?.[k]));
  const choisies = personnes.filter((h) => (filters?.memberProfileKeys || []).includes(h.profileKey));
  const naturesPossibles = choisies.length
    ? natures.filter((k) => choisies.some((h) => h.kinds?.[k]))
    : natures;
  return {
    personnes,
    types: types.filter((t) => {
      const k = appointmentKind(t.value);
      return k === 'other' || naturesPossibles.includes(k);
    }),
  };
}

const TYPES_ENTRETIENS = new Set(['maintenance', 'service']);

/**
 * Types de RDV d'une entreprise : Entretien et SAV n'existent qu'avec le module Entretiens.
 * Le type du RDV ouvert reste proposé (un ancien RDV garde son libellé).
 * @param {Array<{ value: string }>} types
 * @param {{ entretiens: boolean, courant?: string|null }} p
 */
export function typesSelonModules(types, { entretiens, courant = null }) {
  return entretiens ? types : types.filter((t) => !TYPES_ENTRETIENS.has(t.value) || t.value === courant);
}

/**
 * Filtres remis en cohérence après un changement d'étage : une personne ou un
 * type que l'étage du dessus ne propose plus est retiré de la sélection. Équipe
 * pas encore chargée ⇒ les personnes choisies sont conservées (on ne sait pas).
 * @param {{ kinds?: object, memberProfileKeys?: string[], appointmentType?: string|null }} filters
 * @param {Array} teamList
 * @param {Array<{ value: string }>} types
 * @returns {object} filtres (mêmes clés, sélection nettoyée)
 */
export function purgerFiltres(filters, teamList = [], types = []) {
  const offertes = new Set(optionsEntonnoir(filters, teamList, types).personnes.map((h) => h.profileKey));
  const memberProfileKeys = teamList.length
    ? (filters.memberProfileKeys || []).filter((k) => offertes.has(k))
    : (filters.memberProfileKeys || []);
  const typesOfferts = optionsEntonnoir({ ...filters, memberProfileKeys }, teamList, types).types;
  const appointmentType = typesOfferts.some((t) => t.value === filters.appointmentType)
    ? filters.appointmentType
    : null;
  return { ...filters, memberProfileKeys, appointmentType };
}

/** RDV visible selon les humains sélectionnés (Set de recordIds). null/vide = tout. */
export function matchesMemberFilter(appt, selectedRecordIds) {
  if (!selectedRecordIds || selectedRecordIds.size === 0) return true;
  if (appt?.assigned_commercial_id && selectedRecordIds.has(appt.assigned_commercial_id)) return true;
  return (appt?.technician_ids || []).some((id) => selectedRecordIds.has(id));
}

// ----------------------------------------------------------------------------
// Souplesse (spec 2026-09-12 « fenêtres d'abord, heures ensuite »)
// ----------------------------------------------------------------------------
/**
 * Un RDV est « adaptable » tant que son heure n'est pas communiquée au client,
 * que sa souplesse est > 0 — et qu'il reste quelque chose à organiser : un RDV
 * passé, facturé, réalisé ou annulé n'est plus adaptable (rien à afficher).
 * @param {{ aujourdhui?: string }} [opts]  YYYY-MM-DD ; sans date, le passé n'est pas écarté
 */
export function estAdaptable(appt, flexDefaut = 30, { aujourdhui } = {}) {
  if (!appt) return false;
  if (['cancelled', 'completed', 'no_show'].includes(appt.status)) return false;
  if (appt.target_invoiced === true) return false;
  if (aujourdhui && appt.scheduled_date && appt.scheduled_date < aujourdhui) return false;
  return souplesseEffective(appt, flexDefaut) > 0;
}

/**
 * Fenêtre de tolérance d'un RDV pour l'affichage (bande derrière le bloc) :
 * du début au plus tôt à la fin au plus tard, en minutes depuis minuit.
 * @returns {{ debutMinutes: number, finMinutes: number, flex: number }|null}
 */
export function fenetreDe(appt, { flexDefaut = 30, demiJournee } = {}) {
  const t = toleranceDe(appt, { souplesse: true, flexDefaut, demiJournee });
  if (!t || t.flex === 0) return null;
  const borne = (m) => Math.max(0, Math.min(23 * 60 + 59, m));
  return { debutMinutes: borne(t.min), finMinutes: borne(t.max + (appt.duration_minutes || 60)), flex: t.flex };
}

/**
 * Ville(s) de travail d'une journée, pour une ligne de technicien du Planning
 * quand la journée n'a pas de grand secteur (jour d'installation : le secteur
 * ne se déduit que des entretiens). Dans l'ordre des RDV ; plusieurs villes →
 * la première et le nombre des autres (« Gaillac +2 »). Congés et RDV annulés
 * ne comptent pas.
 * @param {Array<{ appointment_type?: string, status?: string, city?: string|null, scheduled_start?: string|null }>|null|undefined} rdvs
 * @returns {string|null}
 */
export function villesDeJournee(rdvs) {
  const poses = (rdvs || [])
    .filter((r) => r.appointment_type !== 'leave' && r.status !== 'cancelled' && r.status !== 'no_show'
      && String(r.city || '').trim())
    .sort((a, b) => String(a.scheduled_start || '').localeCompare(String(b.scheduled_start || '')));
  const villes = [];
  for (const r of poses) {
    const ville = String(r.city).trim();
    if (!villes.some((v) => v.toLowerCase() === ville.toLowerCase())) villes.push(ville);
  }
  if (villes.length === 0) return null;
  return villes.length === 1 ? villes[0] : `${villes[0]} +${villes.length - 1}`;
}
