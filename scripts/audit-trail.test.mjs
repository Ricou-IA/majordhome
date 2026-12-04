// scripts/audit-trail.test.mjs — mise en forme du mouchard (src/lib/auditTrail.js)
// node --test scripts/audit-trail.test.mjs
//
// Le journal d'audit est écrit par un trigger Postgres (migration 20260916_3) :
// une ligne = QUI / QUAND / QUOI (champs modifiés, old/new) / PAR OÙ (RPC ou
// vue). Ce module transforme ces lignes brutes en entrées lisibles pour
// l'Historique d'un lead et d'un RDV. Ce test verrouille la lecture humaine :
// libellés FR, dates/heures/montants formatés, ids résolus en noms, auteur
// « Automatisation » quand aucun humain n'est derrière l'écriture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_FIELD_LABELS,
  buildAuditEntry,
  formatAuditValue,
  mergeTimeline,
  toNameMap,
} from '../src/lib/auditTrail.js';

const PHILIPPE = '69e365ef-b0a0-48b2-bd58-9c6c4f415c3f';
const STATUS_RDV = 'e23d04b8-da2e-4477-8e1c-b92868b682ae';
const STATUS_DEVIS = '11111111-2222-4333-8444-555555555555';

const resolvers = {
  status_id: new Map([[STATUS_RDV, 'RDV planifié'], [STATUS_DEVIS, 'Devis envoyé']]),
  assigned_user_id: new Map([['8113ed48-5979-4ba9-a789-a4331ed25f00', 'Philippe Mazel']]),
};

const leadUpdate = {
  id: 1,
  table_name: 'leads',
  record_id: '212c9c6c-96aa-4784-8d19-7387e7d3d990',
  lead_id: '212c9c6c-96aa-4784-8d19-7387e7d3d990',
  action: 'UPDATE',
  changed_fields: ['appointment_date', 'notes', 'probability', 'status_id'],
  old_values: { appointment_date: '2026-09-16', notes: null, probability: 50, status_id: STATUS_RDV },
  new_values: { appointment_date: '2026-09-18', notes: 'Rappeler avant', probability: 60, status_id: STATUS_DEVIS },
  changed_by: PHILIPPE,
  changed_by_name: 'Philippe Mazel',
  changed_by_role: 'authenticated',
  source: 'update_majordhome_lead',
  changed_at: '2026-09-16T13:05:30.645Z',
};

test('une modification de lead par un humain : auteur, chemin, champs libellés et formatés', () => {
  const e = buildAuditEntry(leadUpdate, { resolvers });
  assert.equal(e.kind, 'audit');
  assert.equal(e.subject, 'Lead');
  assert.equal(e.author, 'Philippe Mazel');
  assert.equal(e.isHuman, true);
  assert.equal(e.sourceLabel, 'fiche lead');
  assert.equal(e.title, 'Modifié par Philippe Mazel via fiche lead');
  assert.equal(e.at, '2026-09-16T13:05:30.645Z');
  assert.deepEqual(
    e.changes.map((c) => [c.label, c.from, c.to]),
    [
      ['Date du RDV', '16/09/2026', '18/09/2026'],
      ['Notes', '—', 'Rappeler avant'],
      ['Probabilité', '50 %', '60 %'],
      ['Statut', 'RDV planifié', 'Devis envoyé'],
    ],
  );
});

test('une modification de RDV depuis le planning : heures en HH:MM, sujet RDV', () => {
  const e = buildAuditEntry({
    id: 2,
    table_name: 'appointments',
    record_id: '96f7a8c0-761f-47a2-8040-efc58a409ce3',
    lead_id: '212c9c6c-96aa-4784-8d19-7387e7d3d990',
    action: 'UPDATE',
    changed_fields: ['scheduled_date', 'scheduled_start'],
    old_values: { scheduled_date: '2026-09-16', scheduled_start: '15:00:00' },
    new_values: { scheduled_date: '2026-09-18', scheduled_start: '16:30:00' },
    changed_by: PHILIPPE,
    changed_by_name: 'Philippe Mazel',
    changed_by_role: 'authenticated',
    source: 'majordhome_appointments',
    changed_at: '2026-09-16T13:05:30.475Z',
  });
  assert.equal(e.subject, 'RDV');
  assert.equal(e.sourceLabel, 'planning');
  assert.deepEqual(
    e.changes.map((c) => [c.label, c.from, c.to]),
    [
      ['Date du RDV', '16/09/2026', '18/09/2026'],
      ['Heure de début', '15:00', '16:30'],
    ],
  );
});

test('une écriture sans humain derrière est une automatisation, avec son chemin', () => {
  const e = buildAuditEntry({
    ...leadUpdate,
    changed_by: null,
    changed_by_name: null,
    changed_by_role: 'service_role',
    source: 'pennylane_sync_update_quote_fields',
  });
  assert.equal(e.author, 'Automatisation');
  assert.equal(e.isHuman, false);
  assert.equal(e.sourceLabel, 'synchro Pennylane');
  assert.equal(e.title, 'Modifié par Automatisation via synchro Pennylane');
});

test('un chemin inconnu est montré tel quel, un chemin absent ne produit pas de « via »', () => {
  assert.equal(buildAuditEntry({ ...leadUpdate, source: 'rpc_toute_neuve' }).sourceLabel, 'rpc_toute_neuve');
  const sans = buildAuditEntry({ ...leadUpdate, source: null });
  assert.equal(sans.sourceLabel, null);
  assert.equal(sans.title, 'Modifié par Philippe Mazel');
});

test('un auteur sans profil résolu reste identifiable comme humain', () => {
  const e = buildAuditEntry({ ...leadUpdate, changed_by_name: null });
  assert.equal(e.author, 'Utilisateur inconnu');
  assert.equal(e.isHuman, true);
});

test('un id non résolu est abrégé plutôt qu’étalé sur 36 caractères', () => {
  const e = buildAuditEntry({
    ...leadUpdate,
    changed_fields: ['status_id'],
    old_values: { status_id: STATUS_RDV },
    new_values: { status_id: 'deadbeef-0000-4000-8000-000000000000' },
  }, { resolvers });
  assert.deepEqual(e.changes.map((c) => [c.from, c.to]), [['RDV planifié', 'deadbeef…']]);
});

test('une création ne liste que les champs qui situent la fiche, jamais la ligne entière', () => {
  const e = buildAuditEntry({
    ...leadUpdate,
    action: 'INSERT',
    changed_fields: ['id', 'org_id', 'first_name', 'last_name', 'status_id', 'assigned_user_id', 'email', 'created_at'],
    old_values: null,
    new_values: {
      id: leadUpdate.record_id, org_id: 'x', first_name: 'VALERIE', last_name: 'PERRON',
      status_id: STATUS_RDV, assigned_user_id: '8113ed48-5979-4ba9-a789-a4331ed25f00',
      email: 'v@example.org', created_at: '2026-09-16T12:52:59Z',
    },
    source: 'create_majordhome_lead',
  }, { resolvers });
  assert.equal(e.title, 'Créé par Philippe Mazel via création de lead');
  assert.deepEqual(
    e.changes.map((c) => [c.label, c.from, c.to]),
    [
      ['Statut', null, 'RDV planifié'],
      ['Commercial assigné', null, 'Philippe Mazel'],
    ],
  );
});

test('une suppression ne détaille rien : le fait suffit', () => {
  const e = buildAuditEntry({ ...leadUpdate, action: 'DELETE', changed_fields: ['id', 'last_name'], new_values: null, old_values: { id: 'x', last_name: 'PERRON' }, source: 'lead_hard_delete' });
  assert.equal(e.title, 'Supprimé par Philippe Mazel via suppression définitive');
  assert.deepEqual(e.changes, []);
});

test('formatage des valeurs : booléens, montants, minutes, horodatages, texte long, objets, champ inconnu', () => {
  assert.equal(formatAuditValue('leads', 'email_sent', true), 'Oui');
  assert.equal(formatAuditValue('leads', 'email_sent', false), 'Non');
  assert.equal(formatAuditValue('leads', 'order_amount_ht', 1234.5), '1 234,50 €');
  assert.equal(formatAuditValue('appointments', 'duration_minutes', 90), '90 min');
  assert.match(formatAuditValue('leads', 'last_call_date', '2026-09-16T13:05:30Z'), /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  assert.equal(formatAuditValue('leads', 'notes', 'a'.repeat(200)).length, 121); // 120 + …
  assert.equal(formatAuditValue('leads', 'external_data', { a: 1 }), '{"a":1}');
  assert.equal(formatAuditValue('leads', 'champ_futur', 'brut'), 'brut');
  assert.equal(formatAuditValue('leads', 'notes', ''), '—');
  assert.equal(formatAuditValue('leads', 'notes', null), '—');
  // Un champ inconnu du dictionnaire garde son nom technique en libellé.
  const e = buildAuditEntry({ ...leadUpdate, changed_fields: ['champ_futur'], old_values: { champ_futur: 1 }, new_values: { champ_futur: 2 } });
  assert.deepEqual(e.changes.map((c) => c.label), ['champ_futur']);
});

test('le dictionnaire couvre la date du RDV des deux côtés (lead et planning) avec le même mot', () => {
  assert.equal(AUDIT_FIELD_LABELS.leads.appointment_date, 'Date du RDV');
  assert.equal(AUDIT_FIELD_LABELS.appointments.scheduled_date, 'Date du RDV');
});

test('toNameMap accepte les formes des référentiels existants (label / name / full_name / display_name)', () => {
  const m = toNameMap([
    { id: 'a', label: 'Statut A' },
    { id: 'b', name: 'Source B' },
    { id: 'c', full_name: 'Commercial C' },
    { id: 'd', display_name: 'Tech D' },
    { id: null, label: 'ignoré' },
  ]);
  assert.deepEqual([...m.entries()], [['a', 'Statut A'], ['b', 'Source B'], ['c', 'Commercial C'], ['d', 'Tech D']]);
});

test('mergeTimeline fusionne activités et audit par date décroissante en gardant la nature de chaque entrée', () => {
  const activities = [
    { id: 'act-1', activity_type: 'lead_created', created_at: '2026-09-16T12:52:59Z', description: 'Lead cree' },
    { id: 'act-2', activity_type: 'status_changed', created_at: '2026-09-16T12:53:19Z', description: 'Statut' },
  ];
  const audit = [buildAuditEntry({ ...leadUpdate, changed_at: '2026-09-16T13:05:30Z' })];
  const merged = mergeTimeline(activities, audit);
  assert.deepEqual(merged.map((x) => [x.kind, x.id]), [['audit', 'audit-1'], ['activity', 'act-2'], ['activity', 'act-1']]);
  assert.equal(merged[1].at, '2026-09-16T12:53:19Z');
});

test('un RDV posé sans humain dit QUI l’a posé : agent téléphonique, client en ligne, sinon automatisation', () => {
  const pose = (source) => buildAuditEntry({
    id: 9, table_name: 'appointments', record_id: '96e39f2e-0cca-4dc1-8c55-a53a51ab7cdb', lead_id: null,
    action: 'INSERT', changed_fields: ['scheduled_date', 'source'],
    old_values: null, new_values: { scheduled_date: '2026-10-16', appointment_type: 'maintenance', source },
    changed_by: null, changed_by_name: null, changed_by_role: 'service_role', source: 'auto_rdv_poser',
    changed_at: '2026-10-04T10:00:00Z',
  });
  assert.equal(pose('auto_rdv:agent').title, 'Créé par l’agent téléphonique via prise de rendez-vous');
  assert.equal(pose('auto_rdv:agent').isHuman, false);
  assert.equal(pose('auto_rdv:client').title, 'Créé par le client (prise de RDV en ligne) via prise de rendez-vous');
  assert.equal(pose('autre').author, 'Automatisation');
  // Les décalages de voisins (UPDATE) ne disent pas qui a déclenché la pose : automatisation.
  const decale = buildAuditEntry({ ...leadUpdate, table_name: 'appointments', changed_by: null, changed_by_name: null,
    changed_by_role: 'service_role', source: 'auto_rdv_poser', new_values: { scheduled_start: '09:00', source: 'auto_rdv:agent' },
    old_values: { scheduled_start: '08:30' }, changed_fields: ['scheduled_start'] });
  assert.equal(decale.author, 'Automatisation');
});

// ── Fiche client (migration 20261116_5) ─────────────────────────────────────
const CLIENT = '608e1de5-6c90-42fe-b7e0-c009ec9d87ec';
const EQUIP = '11111111-aaaa-4bbb-8ccc-222222222222';

test('fiche client : le verbe s’accorde, libellés FR, source « fiche client »', () => {
  const e = buildAuditEntry({
    id: 20, table_name: 'clients', record_id: CLIENT, client_id: CLIENT, action: 'UPDATE',
    changed_fields: ['address', 'mail_optin', 'phone'],
    old_values: { address: 'QUARTIER GUMLE', mail_optin: true, phone: '0678716837' },
    new_values: { address: '12 route du Gers', mail_optin: false, phone: '0600000000' },
    changed_by: PHILIPPE, changed_by_name: 'Philippe Mazel', changed_by_role: 'authenticated',
    source: 'majordhome_clients_all', changed_at: '2026-11-16T10:00:00Z',
  });
  assert.equal(e.subject, 'Fiche');
  assert.equal(e.title, 'Modifiée par Philippe Mazel via fiche client');
  assert.deepEqual(e.changes.map((c) => [c.label, c.from, c.to]), [
    ['Adresse', 'QUARTIER GUMLE', '12 route du Gers'],
    ['Accepte les emails', 'Oui', 'Non'],
    ['Téléphone', '0678716837', '0600000000'],
  ]);
});

test('contrat : « statut » se lit avec les statuts de contrat, pas ceux des RDV ; montants et dates formatés', () => {
  const resolversClient = {
    status: new Map([['cancelled', 'Annulé'], ['pending', 'En attente de confirmation']]), // statuts de RDV
    'contracts.status': new Map([['active', 'Actif'], ['cancelled', 'Clos'], ['pending', 'En attente']]),
    'contracts.maintenance_month': new Map([['11', 'Novembre']]),
  };
  const e = buildAuditEntry({
    id: 21, table_name: 'contracts', record_id: EQUIP, client_id: CLIENT, action: 'UPDATE',
    changed_fields: ['amount', 'end_date', 'maintenance_month', 'status'],
    old_values: { amount: 190, end_date: null, maintenance_month: null, status: 'active' },
    new_values: { amount: 210.5, end_date: '2026-12-31', maintenance_month: 11, status: 'cancelled' },
    changed_by: PHILIPPE, changed_by_name: 'Philippe Mazel', changed_by_role: 'authenticated',
    source: 'majordhome_contracts_write', changed_at: '2026-11-16T10:05:00Z',
  }, { resolvers: resolversClient });
  assert.equal(e.title, 'Modifié par Philippe Mazel via fiche contrat');
  assert.deepEqual(e.changes.map((c) => [c.label, c.from, c.to]), [
    ['Montant', '190,00 €', '210,50 €'],
    ['Date de fin', '—', '31/12/2026'],
    ['Mois d’entretien', '—', 'Novembre'],
    ['Statut', 'Actif', 'Clos'],
  ]);
  // Sans clé `table.champ`, le résolveur générique reste utilisé (RDV).
  assert.equal(formatAuditValue('appointments', 'status', 'cancelled', resolversClient), 'Annulé');
});

test('équipement qui entre au contrat ou en sort : dit comme tel, avec l’équipement nommé', () => {
  const resolversClient = { equipment_id: new Map([[EQUIP, 'Poêle à granulés · INVICTA Antaya']]) };
  const lien = (action, valeurs) => buildAuditEntry({
    id: 22, table_name: 'contract_equipments', record_id: EQUIP, client_id: CLIENT, action,
    changed_fields: ['contract_id', 'equipment_id'], ...valeurs,
    changed_by: PHILIPPE, changed_by_name: 'Philippe Mazel', changed_by_role: 'authenticated',
    source: 'majordhome_contract_equipments', changed_at: '2026-11-16T10:10:00Z',
  }, { resolvers: resolversClient });
  const ajout = lien('INSERT', { old_values: null, new_values: { contract_id: CLIENT, equipment_id: EQUIP } });
  assert.equal(ajout.subject, 'Contrat');
  assert.equal(ajout.title, 'Équipement ajouté au contrat par Philippe Mazel via équipements du contrat');
  assert.deepEqual(ajout.changes, [{ field: 'equipment_id', label: 'Équipement', from: null, to: 'Poêle à granulés · INVICTA Antaya' }]);
  const retrait = lien('DELETE', { old_values: { contract_id: CLIENT, equipment_id: EQUIP }, new_values: null });
  assert.equal(retrait.title, 'Équipement retiré du contrat par Philippe Mazel via équipements du contrat');
  assert.equal(retrait.changes[0].to, 'Poêle à granulés · INVICTA Antaya');
});

test('équipement supprimé : on sait lequel (la ligne n’existe plus)', () => {
  const e = buildAuditEntry({
    id: 23, table_name: 'equipments', record_id: EQUIP, client_id: CLIENT, action: 'DELETE',
    changed_fields: ['brand', 'model'], old_values: { brand: 'INVICTA', model: 'Antaya', serial_number: 'X1' }, new_values: null,
    changed_by: PHILIPPE, changed_by_name: 'Philippe Mazel', changed_by_role: 'authenticated',
    source: 'majordhome_equipments', changed_at: '2026-11-16T10:15:00Z',
  });
  assert.equal(e.title, 'Supprimé par Philippe Mazel via fiche équipement');
  assert.deepEqual(e.changes.map((c) => [c.label, c.to]), [['Marque', 'INVICTA'], ['Modèle', 'Antaya']]);
});

test('écriture sans humain sur la fiche : synchro Pennylane, jamais « Utilisateur inconnu »', () => {
  const e = buildAuditEntry({
    id: 24, table_name: 'clients', record_id: CLIENT, client_id: CLIENT, action: 'UPDATE',
    changed_fields: ['email'], old_values: { email: 'a@example.invalid' }, new_values: { email: 'b@example.invalid' },
    changed_by: null, changed_by_name: null, changed_by_role: 'service_role',
    source: 'pennylane_sync_update_client_fields', changed_at: '2026-11-16T10:20:00Z',
  });
  assert.equal(e.title, 'Modifiée par Automatisation via synchro Pennylane');
  assert.equal(e.isHuman, false);
});

// ── Cartes Entretien / SAV (migration 20261117_1) ───────────────────────────
import { estEcritureMecanique, sujetIntervention } from '../src/lib/auditTrail.js';

const SAV = '24f1cda0-9b19-4aa0-aacc-9ca330a35ad2';

test('carte SAV : état, urgence et devis se lisent en clair, le verbe s’accorde', () => {
  const resolversClient = {
    status: new Map([['scheduled', 'Planifié (RDV)']]),
    'interventions.workflow_status': new Map([['demande', 'Demande'], ['realise', 'Réalisé']]),
    'interventions.sav_urgency': new Map([['urgent', 'Urgent'], ['normal', 'Normal']]),
    'interventions.devis_status': new Map([['envoye', 'Envoyé']]),
  };
  const row = {
    id: 30, table_name: 'interventions', record_id: SAV, client_id: CLIENT, action: 'UPDATE',
    changed_fields: ['devis_amount', 'devis_status', 'invoiced_at', 'sav_urgency', 'workflow_status'],
    old_values: { devis_amount: null, devis_status: null, invoiced_at: null, sav_urgency: 'urgent', workflow_status: 'demande' },
    new_values: { devis_amount: 320, devis_status: 'envoye', invoiced_at: '2026-11-17T09:00:00Z', sav_urgency: 'normal', workflow_status: 'realise' },
    changed_by: PHILIPPE, changed_by_name: 'Philippe Mazel', changed_by_role: 'authenticated',
    source: 'majordhome_interventions', changed_at: '2026-11-17T09:00:00Z',
  };
  const e = buildAuditEntry(row, { resolvers: resolversClient, subjectOf: (r) => sujetIntervention(r, { intervention_type: 'sav', parent_id: null }) });
  assert.equal(e.subject, 'SAV');
  assert.equal(e.title, 'Modifiée par Philippe Mazel via fiche Entretien / SAV');
  const parChamp = Object.fromEntries(e.changes.map((c) => [c.label, [c.from, c.to]]));
  assert.deepEqual(parChamp['État'], ['Demande', 'Réalisé']);
  assert.deepEqual(parChamp['Urgence'], ['Urgent', 'Normal']);
  assert.deepEqual(parChamp['Devis'], ['—', 'Envoyé']);
  assert.deepEqual(parChamp['Montant du devis'], ['—', '320,00 €']);
  assert.match(parChamp['Facturé le'][1], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  // Sans sujet fourni : le sujet par défaut de la table.
  assert.equal(buildAuditEntry(row).subject, 'Intervention');
});

test('demande SAV créée : ce qui la situe (état, urgence, description), pas la ligne entière', () => {
  const e = buildAuditEntry({
    id: 31, table_name: 'interventions', record_id: SAV, client_id: CLIENT, action: 'INSERT',
    changed_fields: ['intervention_type', 'sav_description', 'sav_urgency', 'workflow_status', 'project_id'],
    old_values: null,
    new_values: { intervention_type: 'sav', sav_description: 'Poêle en défaut', sav_urgency: 'urgent', workflow_status: 'demande', project_id: CLIENT },
    changed_by: PHILIPPE, changed_by_name: 'Philippe Mazel', changed_by_role: 'authenticated',
    source: 'majordhome_interventions', changed_at: '2026-11-17T08:00:00Z',
  }, { subjectOf: (r) => sujetIntervention(r) });
  assert.equal(e.subject, 'SAV');
  assert.equal(e.title, 'Créée par Philippe Mazel via fiche Entretien / SAV');
  assert.deepEqual(e.changes.map((c) => c.label), ['État', 'Urgence', 'Description']);
});

test('lignes par équipement : création et purge sont mécaniques, leurs modifications restent', () => {
  const enfant = (action, valeurs) => ({ table_name: 'interventions', action, ...valeurs });
  assert.equal(estEcritureMecanique(enfant('INSERT', { new_values: { parent_id: SAV } })), true);
  assert.equal(estEcritureMecanique(enfant('DELETE', { old_values: { parent_id: SAV } })), true);
  assert.equal(estEcritureMecanique(enfant('UPDATE', { new_values: { workflow_status: 'realise' }, old_values: { workflow_status: 'planifie' } })), false);
  // Une carte (sans parent) n'est jamais masquée, ni une autre table.
  assert.equal(estEcritureMecanique(enfant('INSERT', { new_values: { intervention_type: 'sav' } })), false);
  assert.equal(estEcritureMecanique({ table_name: 'equipments', action: 'INSERT', new_values: { parent_id: SAV } }), false);
});

test('sujet d’une intervention : SAV, Entretien, Certificat d’un équipement, sinon rien', () => {
  const maj = { table_name: 'interventions', action: 'UPDATE', new_values: { workflow_status: 'realise' }, old_values: { workflow_status: 'planifie' } };
  assert.equal(sujetIntervention(maj, { intervention_type: 'entretien', parent_id: null }), 'Entretien');
  assert.equal(sujetIntervention(maj, { intervention_type: 'entretien', parent_id: SAV }, 'Poêle à granulés'), 'Certificat · Poêle à granulés');
  assert.equal(sujetIntervention(maj, { intervention_type: 'entretien', parent_id: SAV }), 'Certificat');
  // Intervention supprimée depuis : une modification ne dit plus son type.
  assert.equal(sujetIntervention(maj, null), null);
  assert.equal(sujetIntervention({ table_name: 'interventions', action: 'DELETE', old_values: { intervention_type: 'sav' } }), 'SAV');
  assert.equal(sujetIntervention({ table_name: 'clients', action: 'UPDATE' }), null);
});

test('rapport d’intervention SAV : le journal dit « édité » ou « envoyé », jamais le JSON de la trace', () => {
  const editee = { rapport_sav: { path: 'o/p/i/rapport-intervention.pdf', edite_le: '2026-11-19T10:00:00Z', contenu: { travaux: 'Fait' } } };
  assert.equal(formatAuditValue('interventions', 'metadata', editee), 'Rapport d’intervention édité');
  assert.equal(
    formatAuditValue('interventions', 'metadata', { rapport_sav: { ...editee.rapport_sav, envoye_le: '2026-11-19T10:05:00Z', envoye_a: 'a@b.fr' } }),
    'Rapport d’intervention envoyé à a@b.fr',
  );
  // Autre contenu de metadata, ou autre table : comportement inchangé.
  assert.equal(formatAuditValue('interventions', 'metadata', { autre: 1 }), '{"autre":1}');
  assert.equal(formatAuditValue('equipments', 'metadata', { rapport_sav: {} }), '{"rapport_sav":{}}');
});

// ── Fusion de deux fiches client (2026-12-04) ──────────────────────────────────
test('les déplacements d’une fusion ne font pas de ligne, la fiche qui reste en fait une', () => {
  const deplacement = { table_name: 'equipments', action: 'UPDATE', source: 'client_merge', record_id: 'e1' };
  const fiche = { table_name: 'clients', action: 'UPDATE', source: 'client_merge', record_id: 'c-reste' };
  const absorbee = { table_name: 'clients', action: 'UPDATE', source: 'client_merge', record_id: 'c-absorbee' };
  assert.equal(estEcritureMecanique(deplacement, 'c-reste'), true);
  assert.equal(estEcritureMecanique(fiche, 'c-reste'), false);
  assert.equal(estEcritureMecanique(absorbee, 'c-reste'), true);
  assert.equal(estEcritureMecanique({ table_name: 'clients', action: 'UPDATE', source: 'majordhome_clients', record_id: 'c-absorbee' }, 'c-reste'), false);
});

test('la source d’une fusion a son libellé', () => {
  const e = buildAuditEntry({ table_name: 'clients', action: 'UPDATE', source: 'client_merge', changed_fields: ['internal_notes'], old_values: {}, new_values: { internal_notes: 'x' }, changed_at: '2026-12-04T10:00:00Z' });
  assert.equal(e.sourceLabel, 'fusion de fiches');
});

test('R701 : le marqueur de fusion se lit en français dans l’historique', () => {
  assert.equal(AUDIT_FIELD_LABELS.clients.merged_into, 'Fusionnée dans');
  assert.equal(AUDIT_FIELD_LABELS.clients.merged_at, 'Fusionnée le');
  const quand = '2026-12-04T21:22:33Z';
  assert.equal(formatAuditValue('clients', 'merged_at', quand), formatAuditValue('clients', 'archived_at', quand));
  const id = '9d4706cd-57a8-4343-90e6-c591b9548205';
  assert.equal(formatAuditValue('clients', 'merged_into', id, { 'clients.merged_into': new Map([[id, 'Fiche Essai (CLI-00001)']]) }), 'Fiche Essai (CLI-00001)');
});
