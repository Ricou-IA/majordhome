import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appointmentKind, buildPersonColorMaps, resolveAppointmentColor,
  buildTeamList, matchesKindFilter, matchesMemberFilter, expandAppointmentBlocks,
  optionsEntonnoir, purgerFiltres, typesSelonModules,
  resolveCommercialMemberId, commercialAPoserSurLead, INVOICED_EVENT_COLOR, FALLBACK_PERSON_COLOR, dureeImposee, VT_DURATION_MINUTES, villesDeJournee,
} from '../src/lib/planningEvents.js';

// Fixtures inspirées des vraies données Mayer (Philippe = tech + commercial).
const members = [
  { id: 'tm-ludo', user_id: 'p-ludo', display_name: 'Ludovic Robert', calendar_color: '#EF4444' },
  { id: 'tm-phil', user_id: 'p-phil', display_name: 'Philippe Mazel', calendar_color: '#3B82F6' },
];
const commercials = [
  { id: 'co-phil', profile_id: 'p-phil', full_name: 'Philippe Mazel' },
];
const maps = buildPersonColorMaps({ members, commercials });

test('appointmentKind: buckets par type', () => {
  assert.equal(appointmentKind('rdv_technical'), 'commercial');
  assert.equal(appointmentKind('rdv_agency'), 'commercial');
  assert.equal(appointmentKind('maintenance'), 'intervention');
  assert.equal(appointmentKind('installation'), 'intervention');
  assert.equal(appointmentKind('other'), 'other');
});

test('resolveAppointmentColor: intervention -> couleur du technicien', () => {
  const appt = { appointment_type: 'maintenance', technician_ids: ['tm-ludo'], assigned_commercial_id: null, target_invoiced: false };
  assert.equal(resolveAppointmentColor(appt, maps), '#EF4444');
});

test('resolveAppointmentColor: VT commerciale -> couleur du commercial (profil partagé)', () => {
  const appt = { appointment_type: 'rdv_technical', technician_ids: [], assigned_commercial_id: 'co-phil', target_invoiced: false };
  assert.equal(resolveAppointmentColor(appt, maps), '#3B82F6');
});

test('resolveAppointmentColor: facturé écrase la couleur personne -> violet', () => {
  const appt = { appointment_type: 'maintenance', technician_ids: ['tm-ludo'], target_invoiced: true };
  assert.equal(resolveAppointmentColor(appt, maps), INVOICED_EVENT_COLOR);
});

test('resolveAppointmentColor: "Autre" -> couleur du propriétaire', () => {
  const appt = { appointment_type: 'other', technician_ids: ['tm-phil'], assigned_commercial_id: null, target_invoiced: false };
  assert.equal(resolveAppointmentColor(appt, maps), '#3B82F6');
});

test('resolveAppointmentColor: non assigné -> fallback', () => {
  const appt = { appointment_type: 'other', technician_ids: [], assigned_commercial_id: null };
  assert.equal(resolveAppointmentColor(appt, maps), FALLBACK_PERSON_COLOR);
});

test('buildTeamList: dédoublonne Philippe (tech + commercial) en 1 humain', () => {
  const list = buildTeamList({ members, commercials });
  const phil = list.filter((h) => h.displayName === 'Philippe Mazel');
  assert.equal(phil.length, 1);
  assert.deepEqual(new Set(phil[0].recordIds), new Set(['tm-phil', 'co-phil']));
  assert.equal(phil[0].color, '#3B82F6');
  assert.equal(phil[0].isTech, true);
  assert.equal(phil[0].isCommercial, true);
});

test('matchesKindFilter: "Autre" toujours visible, buckets respectés', () => {
  assert.equal(matchesKindFilter({ appointment_type: 'other' }, { intervention: false, commercial: false }), true);
  assert.equal(matchesKindFilter({ appointment_type: 'rdv_technical' }, { intervention: true, commercial: false }), false);
  assert.equal(matchesKindFilter({ appointment_type: 'rdv_technical' }, { intervention: true, commercial: true }), true);
  assert.equal(matchesKindFilter({ appointment_type: 'maintenance' }, { intervention: true, commercial: false }), true);
});

// Entonnoir des filtres : rôles réels de l'équipe (technicien / commercial / admin).
const equipe = buildTeamList({
  members: [
    { id: 'tm-antoine', user_id: 'p-antoine', display_name: 'Antoine', role: 'technician' },
    { id: 'tm-eric', user_id: 'p-eric', display_name: 'Eric', role: 'admin' },
    { id: 'tm-phil', user_id: 'p-phil', display_name: 'Philippe', role: 'commercial' },
  ],
  commercials: [{ id: 'co-phil', profile_id: 'p-phil', full_name: 'Philippe' }],
});
const typesRdv = ['rdv_agency', 'rdv_technical', 'rdv_closing', 'installation', 'maintenance', 'service', 'leave', 'other']
  .map((value) => ({ value }));
const TOUT = { intervention: true, commercial: true };
const noms = (liste) => liste.map((h) => h.displayName);
const valeurs = (liste) => liste.map((t) => t.value);

test('buildTeamList: natures portées selon le rôle planning, rôle absent = les deux', () => {
  const parNom = Object.fromEntries(equipe.map((h) => [h.displayName, h.kinds]));
  assert.deepEqual(parNom.Antoine, { intervention: true, commercial: false });
  assert.deepEqual(parNom.Eric, { intervention: false, commercial: true });
  assert.deepEqual(parNom.Philippe, { intervention: false, commercial: true });
  const sansRole = buildTeamList({ members, commercials: [] });
  assert.ok(sansRole.every((h) => h.kinds.intervention && h.kinds.commercial));
});

test('optionsEntonnoir: la nature retient les personnes et les types', () => {
  const tout = optionsEntonnoir({ kinds: TOUT }, equipe, typesRdv);
  assert.deepEqual(noms(tout.personnes), ['Antoine', 'Eric', 'Philippe']);
  assert.equal(tout.types.length, typesRdv.length);

  const inter = optionsEntonnoir({ kinds: { intervention: true, commercial: false } }, equipe, typesRdv);
  assert.deepEqual(noms(inter.personnes), ['Antoine']);
  assert.deepEqual(valeurs(inter.types), ['installation', 'maintenance', 'service', 'leave', 'other']);

  const com = optionsEntonnoir({ kinds: { intervention: false, commercial: true } }, equipe, typesRdv);
  assert.deepEqual(noms(com.personnes), ['Eric', 'Philippe']);
  assert.deepEqual(valeurs(com.types), ['rdv_agency', 'rdv_technical', 'rdv_closing', 'leave', 'other']);
});

test('optionsEntonnoir: les personnes choisies retiennent les types (Eric ≠ installation)', () => {
  const eric = optionsEntonnoir({ kinds: TOUT, memberProfileKeys: ['p-eric'] }, equipe, typesRdv);
  assert.deepEqual(valeurs(eric.types), ['rdv_agency', 'rdv_technical', 'rdv_closing', 'leave', 'other']);
  const mixte = optionsEntonnoir({ kinds: TOUT, memberProfileKeys: ['p-eric', 'p-antoine'] }, equipe, typesRdv);
  assert.equal(mixte.types.length, typesRdv.length);
});

test('purgerFiltres: retire ce que l’étage du dessus ne propose plus', () => {
  const avant = { kinds: { intervention: true, commercial: false }, memberProfileKeys: ['p-eric', 'p-antoine'], appointmentType: 'rdv_technical', status: null };
  const apres = purgerFiltres(avant, equipe, typesRdv);
  assert.deepEqual(apres.memberProfileKeys, ['p-antoine']);
  assert.equal(apres.appointmentType, null);
  assert.equal(apres.status, null);

  // Type conservé s'il reste possible ; congés toujours possibles.
  const garde = purgerFiltres({ kinds: TOUT, memberProfileKeys: ['p-eric'], appointmentType: 'leave' }, equipe, typesRdv);
  assert.equal(garde.appointmentType, 'leave');
  const perdu = purgerFiltres({ kinds: TOUT, memberProfileKeys: ['p-eric'], appointmentType: 'installation' }, equipe, typesRdv);
  assert.equal(perdu.appointmentType, null);

  // Équipe pas encore chargée : on ne retire personne.
  const attente = purgerFiltres({ kinds: TOUT, memberProfileKeys: ['p-eric'], appointmentType: null }, [], typesRdv);
  assert.deepEqual(attente.memberProfileKeys, ['p-eric']);
});

test('matchesMemberFilter: match via commercial OU technicien, vide = tout', () => {
  const sel = new Set(['co-phil', 'tm-phil']);
  assert.equal(matchesMemberFilter({ assigned_commercial_id: 'co-phil', technician_ids: [] }, sel), true);
  assert.equal(matchesMemberFilter({ technician_ids: ['tm-phil'] }, sel), true);
  assert.equal(matchesMemberFilter({ technician_ids: ['tm-ludo'], assigned_commercial_id: null }, sel), false);
  assert.equal(matchesMemberFilter({ technician_ids: ['tm-ludo'] }, null), true);
  assert.equal(matchesMemberFilter({ technician_ids: ['tm-ludo'] }, new Set()), true);
});

test('expandAppointmentBlocks: intervention multi-tech -> 1 bloc par technicien', () => {
  const appt = { appointment_type: 'installation', technician_ids: ['tm-ludo', 'tm-phil'], target_invoiced: false };
  const blocks = expandAppointmentBlocks(appt, maps, null);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map((b) => b.color), ['#EF4444', '#3B82F6']);
  assert.deepEqual(blocks.map((b) => b.idSuffix), ['tm-ludo', 'tm-phil']);
});

test('expandAppointmentBlocks: filtre actif -> seuls les techniciens visibles', () => {
  const appt = { appointment_type: 'installation', technician_ids: ['tm-ludo', 'tm-phil'], target_invoiced: false };
  const blocks = expandAppointmentBlocks(appt, maps, new Set(['tm-ludo']));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].color, '#EF4444');
  assert.equal(blocks[0].idSuffix, 'tm-ludo');
});

test('expandAppointmentBlocks: mono-tech -> 1 bloc unique (idSuffix null)', () => {
  const appt = { appointment_type: 'maintenance', technician_ids: ['tm-ludo'], target_invoiced: false };
  const blocks = expandAppointmentBlocks(appt, maps, null);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].color, '#EF4444');
  assert.equal(blocks[0].idSuffix, null);
});

test('expandAppointmentBlocks: facturé multi-tech -> 1 bloc violet PAR technicien', () => {
  const appt = { appointment_type: 'installation', technician_ids: ['tm-ludo', 'tm-phil'], target_invoiced: true };
  const blocks = expandAppointmentBlocks(appt, maps, null);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map((b) => b.color), [INVOICED_EVENT_COLOR, INVOICED_EVENT_COLOR]);
  assert.deepEqual(blocks.map((b) => b.idSuffix), ['tm-ludo', 'tm-phil']);
});

test('expandAppointmentBlocks: facturé mono-tech -> 1 bloc violet', () => {
  const appt = { appointment_type: 'installation', technician_ids: ['tm-ludo'], target_invoiced: true };
  const blocks = expandAppointmentBlocks(appt, maps, null);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].color, INVOICED_EVENT_COLOR);
  assert.equal(blocks[0].idSuffix, null);
});

test('expandAppointmentBlocks: RDV commercial ne se découpe pas', () => {
  const appt = { appointment_type: 'rdv_technical', technician_ids: ['tm-ludo', 'tm-phil'], assigned_commercial_id: 'co-phil', target_invoiced: false };
  const blocks = expandAppointmentBlocks(appt, maps, null);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].idSuffix, null);
});

test('resolveAppointmentColor: VT prise depuis le planning (team_members.id) -> couleur du commercial', () => {
  // Le planning écrit un team_members.id dans assigned_commercial_id (pas un commercials.id).
  const appt = { appointment_type: 'rdv_technical', technician_ids: [], assigned_commercial_id: 'tm-phil', target_invoiced: false };
  assert.equal(resolveAppointmentColor(appt, maps), '#3B82F6');
});

// Membres assignables à un RDV commercial (rôle commercial/admin) — Mathis n'a pas de
// ligne `commercials`, comme en prod.
const commercialMembers = [
  { id: 'tm-phil', user_id: 'p-phil', display_name: 'Philippe Mazel', role: 'commercial' },
  { id: 'tm-mathis', user_id: 'p-mathis', display_name: 'Mathis Daguts', role: 'commercial' },
];

test('resolveCommercialMemberId: team_members.id stocké -> lui-même', () => {
  assert.equal(resolveCommercialMemberId({ assignedCommercialId: 'tm-mathis', members: commercialMembers, commercials }), 'tm-mathis');
});

test('resolveCommercialMemberId: commercials.id (VT pipeline) -> membre via le profil', () => {
  assert.equal(resolveCommercialMemberId({ assignedCommercialId: 'co-phil', members: commercialMembers, commercials }), 'tm-phil');
});

test('resolveCommercialMemberId: id stocké inconnu -> null, sans repli sur technicianIds', () => {
  const r = resolveCommercialMemberId({ assignedCommercialId: 'co-parti', technicianIds: ['tm-phil'], members: commercialMembers, commercials });
  assert.equal(r, null);
});

test('resolveCommercialMemberId: legacy — commercial rangé en technicien -> repris', () => {
  assert.equal(resolveCommercialMemberId({ assignedCommercialId: null, technicianIds: ['tm-phil'], members: commercialMembers, commercials }), 'tm-phil');
});

test('resolveCommercialMemberId: legacy — vrai technicien en technicianIds -> null (pas assignable)', () => {
  assert.equal(resolveCommercialMemberId({ assignedCommercialId: '', technicianIds: ['tm-ludo'], members: commercialMembers, commercials }), null);
});

test('resolveCommercialMemberId: rien -> null', () => {
  assert.equal(resolveCommercialMemberId({ assignedCommercialId: null, technicianIds: [], members: commercialMembers }), null);
});

// Vécu 2026-12-24 : 6 devis « Non assigné » au Dashboard, projets nés d'une visite posée depuis le planning.
const visite = (assigned_commercial_id, type = 'rdv_technical') => ({ appointment_type: type, assigned_commercial_id });
const poser = (lead, appointment) => commercialAPoserSurLead({ lead, appointment, members: commercialMembers, commercials });

test('commercialAPoserSurLead: lead sans commercial, visite posée depuis le planning (team_members.id) -> fiche commerciale', () => {
  assert.equal(poser({ assigned_user_id: null }, visite('tm-phil')), 'co-phil');
  assert.equal(poser({ assigned_user_id: null }, visite('tm-phil', 'rdv_agency')), 'co-phil');
});

test('commercialAPoserSurLead: visite posée depuis le pipeline (commercials.id) -> tel quel', () => {
  assert.equal(poser({ assigned_user_id: null }, visite('co-phil')), 'co-phil');
});

test('commercialAPoserSurLead: un lead qui a déjà un commercial le garde', () => {
  assert.equal(poser({ assigned_user_id: 'co-michel' }, visite('tm-phil')), null);
});

test('commercialAPoserSurLead: personne sans fiche commerciale, sans commercial, ou RDV non commercial -> rien', () => {
  assert.equal(poser({ assigned_user_id: null }, visite('tm-mathis')), null);
  assert.equal(poser({ assigned_user_id: null }, visite(null)), null);
  assert.equal(poser({ assigned_user_id: null }, visite('tm-phil', 'installation')), null);
  assert.equal(poser(null, visite('tm-phil')), null);
});

test('dureeImposee: une VT (sur place ou agence) se pose en bloc de 1 h', () => {
  assert.equal(dureeImposee('rdv_technical'), VT_DURATION_MINUTES);
  assert.equal(dureeImposee('rdv_agency'), VT_DURATION_MINUTES);
  assert.equal(VT_DURATION_MINUTES, 60);
});

test('dureeImposee: les autres types restent à étirement libre (entretien = barème côté modale)', () => {
  assert.equal(dureeImposee('maintenance'), null);
  assert.equal(dureeImposee('rdv_closing'), null);
  assert.equal(dureeImposee('installation'), null);
  assert.equal(dureeImposee('other'), null);
  assert.equal(dureeImposee(undefined), null);
});

test('villesDeJournee : première ville dans l’ordre des RDV, les autres comptées', () => {
  const rdv = (city, start, extra = {}) => ({ appointment_type: 'installation', status: 'scheduled', city, scheduled_start: start, ...extra });
  assert.equal(villesDeJournee([rdv('Gaillac', '08:00:00')]), 'Gaillac');
  assert.equal(villesDeJournee([rdv('Albi', '14:00:00'), rdv('Gaillac', '08:00:00'), rdv('GAILLAC', '10:00:00')]), 'Gaillac +1');
  assert.equal(villesDeJournee([rdv('Albi', '08:00:00'), rdv('Castres', '10:00:00'), rdv('Revel', '14:00:00')]), 'Albi +2');
  // Congés, RDV annulés et RDV sans ville ne comptent pas.
  assert.equal(villesDeJournee([rdv('Albi', '08:00:00', { status: 'cancelled' }), rdv('', '09:00:00'), rdv('Revel', '10:00:00', { appointment_type: 'leave' })]), null);
  assert.equal(villesDeJournee(null), null);
});

test('typesSelonModules : sans le module Entretiens, ni Entretien ni SAV, sauf le type du RDV ouvert', () => {
  const types = ['rdv_technical', 'maintenance', 'service', 'installation', 'other'].map((value) => ({ value }));
  const valeurs = (p) => typesSelonModules(types, p).map((t) => t.value);
  assert.deepEqual(valeurs({ entretiens: true }), types.map((t) => t.value));
  assert.deepEqual(valeurs({ entretiens: false }), ['rdv_technical', 'installation', 'other']);
  assert.deepEqual(valeurs({ entretiens: false, courant: 'service' }), ['rdv_technical', 'service', 'installation', 'other']);
});
