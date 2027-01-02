/**
 * appointments.service.js - Arpet
 * ============================================================================
 * Service de gestion du planning et des rendez-vous.
 *
 * Utilise majordhome.appointments via la vue publique majordhome_appointments.
 * Les techniciens sont dans majordhome.team_members via majordhome_team_members.
 *
 * IMPORTANT: Les tables appointments et team_members utilisent org_id
 * provenant de majordhome.organizations (pas core.organizations).
 * La fonction getMajordhomeOrgId() résout le mapping.
 *
 * @version 1.0.0 - Sprint 2 Planning
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { getMajordhomeOrgId } from '@/lib/serviceHelpers';
import { normaliserSecteur } from '@/lib/tournee/secteurs';
import { googleCalendarService } from '@services/googleCalendar.service';
import { leadsService } from '@services/leads.service';
import { releaseOrphanEntretienCard } from '@services/entretiens.service';
import { logger } from '@lib/logger';
import { champsDeConfirmation } from '@/lib/confirmationRdv';
import { validerImprevu, texteAnnulation, ligneImprevu } from '@/lib/imprevus';
import { imprevusService } from '@services/imprevus.service';
import { estTypeAdaptable } from '@/lib/souplesse';
import { refusRdvFacture, CODE_RDV_FACTURE } from '@/lib/deplacementRdv';
import { versIso } from '@/lib/datesFr';
import { commercialAPoserSurLead } from '@/lib/planningEvents';

// Buckets de type — source unique dans le module pur (re-export pour les callers
// existants : EventModal, EventFormSections).
export { COMMERCIAL_TYPES, TECHNICIAN_TYPES, PHONE_REQUIRED_TYPES } from '@/lib/planningEvents';


// ============================================================================
// CONSTANTES
// ============================================================================

/**
 * Types de RDV avec couleurs FullCalendar. `shortLabel` = libellé des vignettes du
 * calendrier quand la place manque (planningVignette.js) ; absent = le libellé complet.
 */
export const APPOINTMENT_TYPES = [
  { value: 'rdv_agency', label: 'RDV Commercial', shortLabel: 'RDV Co.', color: '#F59E0B', bgClass: 'bg-amber-500' },
  // Libellés en clair (brief UX du 2026-12-16) : « R1 » / « R2 » restent le vocabulaire du
  // code, jamais de l'écran. « 1er » / « 2e » sans exposant : ces libellés vont aussi au PDF.
  { value: 'rdv_technical', label: 'Visite technique (1er RDV)', shortLabel: 'Visite', color: '#3B82F6', bgClass: 'bg-blue-500' },
  // RDV Bouclage R2 : 2ᵉ RDV commercial rattaché à une carte pipeline EXISTANTE
  // (valider options / signer / caler la suite). Ne crée jamais de lead — cf.
  // resolveCardForAppointment + sélection lead-only (EventModal). Couleur = icône
  // modale uniquement (le calendrier colore par intervenant, cf. planningEvents).
  { value: 'rdv_closing', label: '2e RDV commercial (sur un lead existant)', shortLabel: '2e RDV', color: '#6366F1', bgClass: 'bg-indigo-500' },
  { value: 'installation', label: 'Installation', shortLabel: 'Install.', color: '#8B5CF6', bgClass: 'bg-violet-500' },
  { value: 'maintenance', label: 'Entretien', color: '#10B981', bgClass: 'bg-emerald-500' },
  { value: 'service', label: 'SAV', color: '#EF4444', bgClass: 'bg-red-500' },
  // Congés : absence d'une personne, sans client ni carte (2026-09-30). Journée entière
  // au clic dans l'assistant ; bloque la journée du technicien pour le moteur de
  // tournées comme n'importe quel RDV posé sur lui (arrêt fixe, journée non « vide »).
  { value: 'leave', label: 'Congés', color: '#64748B', bgClass: 'bg-secondary-500' },
  // « Autre » reste EN DERNIER : getAppointmentTypeConfig y replie tout type inconnu.
  { value: 'other', label: 'Autre', color: '#6B7280', bgClass: 'bg-secondary-500' },
];

/** Types sans client ni carte kanban (RDV interne / absence) : nom facultatif, personne(s) = toute l'équipe. */
export const FREE_TYPES = ['other', 'leave'];

/**
 * Statuts de RDV
 */
export const APPOINTMENT_STATUSES = [
  { value: 'scheduled', label: 'Planifié', color: 'bg-blue-100 text-blue-700' },
  { value: 'confirmed', label: 'Confirmé', color: 'bg-green-100 text-green-700' },
  { value: 'in_progress', label: 'En cours', color: 'bg-amber-100 text-amber-700' },
  { value: 'completed', label: 'Terminé', color: 'bg-emerald-100 text-emerald-700' },
  { value: 'cancelled', label: 'Annulé', color: 'bg-red-100 text-red-700' },
  { value: 'no_show', label: 'Absent', color: 'bg-secondary-100 text-secondary-700' },
];

/**
 * Niveaux de priorité
 */
export const PRIORITIES = [
  { value: 'low', label: 'Basse', color: 'text-secondary-500' },
  { value: 'normal', label: 'Normale', color: 'text-blue-500' },
  { value: 'high', label: 'Haute', color: 'text-orange-500' },
  { value: 'urgent', label: 'Urgente', color: 'text-red-500' },
];

/**
 * Retourne la config d'un type de RDV
 */
export function getAppointmentTypeConfig(type) {
  return APPOINTMENT_TYPES.find(t => t.value === type) || APPOINTMENT_TYPES[APPOINTMENT_TYPES.length - 1];
}

// ============================================================================
// ORG ID MAPPING — imported from @/lib/serviceHelpers
// ============================================================================

/**
 * Auteur d'un RDV (`appointments.created_by`) = utilisateur courant, résolu ICI
 * et non par les appelants : 9 points d'entrée (EventModal, LeadModal, ChantierModal,
 * EntretienSAVModal, PhoningScreenPop, ClientDetail, Planning, savService…) — en
 * laisser un oublier le champ redonnerait des RDV anonymes (GUITTARD CTR-00129,
 * 2026-09-15 : impossible de dire qui avait posé le 2ᵉ RDV d'entretien).
 * Non bloquant : sans session (cas anormal côté front) on insère avec NULL.
 * @returns {Promise<string|null>}
 */
async function resolveCurrentUserId() {
  try {
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error) throw error;
    return user?.id ?? null;
  } catch (e) {
    logger.warn('[appointments] created_by non résolu (pas de session ?):', e?.message);
    return null;
  }
}

// ============================================================================
// CYCLE DE VIE CARTE <-> RDV (Bloc A)
// ============================================================================

const RDV_PLANIFIE_STATUS_ID = 'e23d04b8-da2e-4477-8e1c-b92868b682ae';

// display_order par status_id (pipeline) — garde forward-only
const STATUS_DISPLAY_ORDER = {
  'ea926b9a-521c-4012-a60b-85b6f7e5c09c': 1, // Nouveau
  '4b1b967d-1c70-4510-8095-60a27e20e244': 2, // Contacté
  'e23d04b8-da2e-4477-8e1c-b92868b682ae': 3, // RDV planifié
  '47937391-5ffa-4804-9b5d-72f3fec6f4fe': 4, // Devis envoyé
  'c717780c-0ba7-4bf1-9e1e-5f014c1e9e2f': 5, // Gagné
  'e0419cea-d0fe-4be5-aba4-56197b2fd4fb': 6, // Perdu
};

// ordre des états chantier — garde forward-only installation
const CHANTIER_ORDER = { gagne: 1, commande_a_faire: 2, commande_recue: 3, planification: 4, realise: 5 };

// Types « commerciaux pipeline » pour le sync forward-only du statut de lead.
// rdv_closing (Bouclage R2) inclus : sur un lead déjà en aval (Devis envoyé / Gagné)
// la garde `order < 3` laisse le statut intact ; il ne peut jamais le régresser.
const VT_TYPES = ['rdv_technical', 'rdv_agency', 'rdv_closing'];

/**
 * Commercial à poser sur un lead qui n'en a pas : celui du RDV commercial (commercials.id), sinon null.
 * @param {{ org_id: string, assigned_user_id: string|null }} lead - org_id = org CORE
 */
async function commercialDuRdvPourLead(appt, lead) {
  if (!lead || lead.assigned_user_id || !appt.assigned_commercial_id) return null;
  const [{ data: commercials, error: comError }, { data: membre, error: membreError }] = await Promise.all([
    leadsService.getCommercials(lead.org_id),
    supabase.from('majordhome_team_members').select('id, user_id')
      .eq('id', appt.assigned_commercial_id).eq('org_id', appt.org_id).maybeSingle(),
  ]);
  if (comError || membreError) logger.error('[appointments] commercial du RDV non résolu:', comError || membreError);
  return commercialAPoserSurLead({ lead, appointment: appt, members: membre ? [membre] : [], commercials: commercials || [] });
}

/**
 * Prise de RDV : avance la carte liée en colonne « planifiée » (forward-only).
 * Ne descend jamais une carte plus avancée, ne touche pas une carte clôturée.
 */
async function syncCardStateOnCreate(appt) {
  if (!appt) return;

  // Entretien / SAV -> planifie
  if (appt.intervention_id) {
    const { error } = await supabase
      .from('majordhome_interventions')
      .update({ workflow_status: 'planifie', updated_at: new Date().toISOString() })
      .eq('id', appt.intervention_id)
      .not('workflow_status', 'in', '(realise,facture)');
    if (error) logger.error('[appointments] syncCreate entretien error:', error);
    return;
  }

  // Installation -> chantier « planification » si en amont (clé = chantier, plus le lead).
  // Une date posée suffit, appros reçues ou non (Eric, 2026-10-07 : « tous les chantiers
  // qui ont une date planifiée en Planification, sinon c'est illisible ») ; la pose
  // provisoire (`poseProvisoire`) ne garde que sa puce / son bloc hachurés.
  // Vue réduite : on pose aussi sur le chantier d'un collègue, que `majordhome_chantiers` ne rendrait pas.
  if (appt.appointment_type === 'installation') {
    if (!appt.chantier_id) return;
    const { data: chantier, error: readError } = await supabase
      .from('majordhome_chantiers_rdv')
      .select('id, org_id, chantier_status')
      .eq('id', appt.chantier_id).maybeSingle();
    if (readError) { logger.error('[appointments] syncCreate install read error:', readError); return; }
    const order = CHANTIER_ORDER[chantier?.chantier_status] ?? 0;
    if (chantier && order < CHANTIER_ORDER.planification) {
      // planification_date = date de passage en planification (même sémantique que
      // chantiersService.updateChantierStatus ; affichée « Planif. » sur la carte chantier)
      const now = new Date();
      const { data: patched, error } = await supabase
        .from('majordhome_chantiers_rdv')
        .update({ chantier_status: 'planification', planification_date: versIso(now), updated_at: now.toISOString() })
        .eq('id', chantier.id).eq('org_id', chantier.org_id)
        .select('id').maybeSingle();
      if (error || !patched) logger.error('[appointments] syncCreate install chantier error:', error || 'aucune ligne (RLS ?)');
    }
    return;
  }
  if (!appt.lead_id) return;

  // Visite Technique -> pipeline « RDV planifié » si en amont, et commercial du RDV si le lead n'en a pas
  if (VT_TYPES.includes(appt.appointment_type)) {
    const { data: lead, error: leadError } = await supabase
      .from('majordhome_leads_rdv').select('org_id, status_id, assigned_user_id').eq('id', appt.lead_id).maybeSingle();
    if (leadError) logger.error('[appointments] syncCreate VT lecture lead error:', leadError);
    const updates = {};
    const order = STATUS_DISPLAY_ORDER[lead?.status_id] ?? 99;
    if (order < 3) updates.status_id = RDV_PLANIFIE_STATUS_ID;
    const commercialId = await commercialDuRdvPourLead(appt, lead);
    if (commercialId) updates.assigned_user_id = commercialId;
    if (Object.keys(updates).length > 0) {
      const { error } = await supabase.rpc('update_majordhome_lead', {
        p_lead_id: appt.lead_id,
        p_updates: { ...updates, updated_at: new Date().toISOString() },
      });
      if (error) logger.error('[appointments] syncCreate VT lead error:', error);
    }
    return;
  }
}

/**
 * Recalcule l'état d'une carte entretien selon la présence d'un RDV actif :
 * >=1 RDV actif -> planifie, 0 -> a_planifier. Ne touche pas les états terminaux.
 */
async function recomputeEntretienWorkflow(interventionId) {
  if (!interventionId) return;
  const { count } = await supabase
    .from('majordhome_appointments')
    .select('id', { count: 'exact', head: true })
    .eq('intervention_id', interventionId)
    .not('status', 'in', '(cancelled,no_show)');
  const nextStatus = count && count > 0 ? 'planifie' : 'a_planifier';
  // Carte entretien SANS contrat qui perd son dernier RDV (retypage, suppression) :
  // retirée plutôt que renvoyée en « À planifier » — un changement de RDV ne crée
  // jamais d'attendu (FREITAS, 2026-10-04). Carte avec contrat ou non vide : reflux.
  if (nextStatus === 'a_planifier' && await releaseOrphanEntretienCard(interventionId)) return;
  // Retour en « À planifier » : scheduled_date et enfants certificat vierges sont
  // effacés en base par le trigger trg_intervention_unschedule (migration 20260918_1).
  const { error } = await supabase
    .from('majordhome_interventions')
    .update({ workflow_status: nextStatus, updated_at: new Date().toISOString() })
    .eq('id', interventionId)
    .not('workflow_status', 'in', '(realise,facture)');
  if (error) logger.error('[appointments] recomputeEntretien error:', error);
}

/**
 * Date de la carte entretien / SAV = date du premier RDV actif qui lui est lié (une carte à
 * plusieurs RDV garde la plus proche). Cartes clôturées intouchées. À appeler après tout
 * changement de date d'un RDV lié.
 */
async function syncInterventionScheduledDate(interventionId) {
  if (!interventionId) return;
  const { data: rows, error: readError } = await supabase
    .from('majordhome_appointments')
    .select('scheduled_date')
    .eq('intervention_id', interventionId)
    .not('status', 'in', '(cancelled,no_show)')
    .order('scheduled_date', { ascending: true })
    .limit(1);
  if (readError) { logger.error('[appointments] syncInterventionScheduledDate read error:', readError); return; }
  const nextDate = rows?.[0]?.scheduled_date;
  if (!nextDate) return; // plus de RDV actif : le reflux « À planifier » (recompute) efface la date côté DB
  const { error } = await supabase
    .from('majordhome_interventions')
    .update({ scheduled_date: nextDate, updated_at: new Date().toISOString() })
    .eq('id', interventionId)
    .not('workflow_status', 'in', '(realise,facture)');
  if (error) logger.error('[appointments] syncInterventionScheduledDate error:', error);
}

/**
 * Chantier qui perd son dernier RDV d'installation actif (annulé / supprimé) :
 * sort de « Planification » — miroir de `syncCardStateOnCreate`. Toujours vers
 * « À planifier », appros reçues ou non (Eric, 2026-10-20 : un RDV annulé = une
 * pose à refaire, la carte doit se voir là où on planifie).
 * N'agit QUE depuis « Planification » : un chantier réceptionné reste réceptionné.
 */
async function recomputeChantierAfterUnschedule(chantierId) {
  if (!chantierId) return;
  const { count, error: countError } = await supabase
    .from('majordhome_appointments')
    .select('id', { count: 'exact', head: true })
    .eq('chantier_id', chantierId)
    .eq('appointment_type', 'installation')
    .not('status', 'in', '(cancelled,no_show)');
  if (countError) { logger.error('[appointments] recomputeChantier count error:', countError); return; }
  if (count > 0) return;
  const { data: chantier, error: readError } = await supabase
    .from('majordhome_chantiers_rdv')
    .select('id, org_id, chantier_status, is_invoiced')
    .eq('id', chantierId).maybeSingle();
  if (readError) { logger.error('[appointments] recomputeChantier read error:', readError); return; }
  if (chantier?.chantier_status !== 'planification') return;
  if (chantier.is_invoiced === true) return; // un chantier facturé ne recule plus (refusReculFacture)
  const { data: patched, error } = await supabase
    .from('majordhome_chantiers_rdv')
    .update({ chantier_status: 'commande_recue', planification_date: null, updated_at: new Date().toISOString() })
    .eq('id', chantier.id).eq('org_id', chantier.org_id)
    .select('id').maybeSingle();
  if (error || !patched) logger.error('[appointments] recomputeChantier error:', error || 'aucune ligne (RLS ?)');
}

/**
 * Suppression / annulation de RDV : recalcule l'état de la carte liée — entretien
 * (retour en « À planifier » si c'était le dernier RDV actif) ou chantier (sortie de
 * « Planification »). Pipeline : no-op. À appeler APRÈS la suppression / le
 * changement de statut.
 */
async function syncCardStateOnDelete(appt) {
  if (appt?.intervention_id) {
    await recomputeEntretienWorkflow(appt.intervention_id);
    return;
  }
  if (appt?.appointment_type === 'installation') {
    await recomputeChantierAfterUnschedule(appt.chantier_id);
  }
}

/**
 * Garde « un RDV facturé ne s'annule ni ne se supprime » (règle pure `refusRdvFacture` ; il se
 * déplace). `updates = null` = suppression. Lecture du RDV en échec ⇒ refus aussi : on ne devine pas.
 * @returns {Promise<Error|null>} l'erreur à rendre (code `rdv_facture`, message à afficher), ou null
 */
async function verifierRdvFacture(appointmentId, updates) {
  if (updates !== null && !('status' in updates)) return null;
  const { data: rdv, error } = await supabase
    .from('majordhome_appointments')
    .select('target_invoiced, status')
    .eq('id', appointmentId)
    .maybeSingle();
  if (error) return error;
  const refus = refusRdvFacture(rdv, updates);
  return refus ? Object.assign(new Error(refus), { code: CODE_RDV_FACTURE }) : null;
}

// ============================================================================
// SERVICE
// ============================================================================

export const appointmentsService = {
  // ==========================================================================
  // APPOINTMENTS - CRUD
  // ==========================================================================

  /**
   * Récupérer les RDV pour une période donnée
   * @param {Object} params
   * @param {string} params.coreOrgId - ID core.organizations
   * @param {string} params.startDate - Date début (YYYY-MM-DD)
   * @param {string} params.endDate - Date fin (YYYY-MM-DD)
   * @param {string} [params.technicianId] - Filtrer par technicien
   * @param {string} [params.appointmentType] - Filtrer par type
   * @param {string} [params.status] - Filtrer par statut
   */
  async getAppointments({ coreOrgId, startDate, endDate, technicianId, appointmentType, status }) {
    try {
      const orgId = await getMajordhomeOrgId(coreOrgId);

      let query = supabase
        .from('majordhome_appointments')
        .select('*')
        .eq('org_id', orgId)
        .gte('scheduled_date', startDate)
        .lte('scheduled_date', endDate)
        .order('scheduled_date', { ascending: true })
        .order('scheduled_start', { ascending: true });

      if (appointmentType) query = query.eq('appointment_type', appointmentType);
      if (status) query = query.eq('status', status);

      const { data, error } = await query;

      if (error) {
        logger.error('[appointments] getAppointments error:', error);
        return { data: null, error };
      }

      // Si filtre technicien, on filtre côté client via appointment_technicians
      let filteredData = data;
      if (technicianId && data?.length > 0) {
        const appointmentIds = data.map(a => a.id);
        const { data: techLinks } = await supabase
          .from('majordhome_appointment_technicians')
          .select('appointment_id')
          .eq('technician_id', technicianId)
          .in('appointment_id', appointmentIds);

        if (techLinks) {
          const linkedIds = new Set(techLinks.map(t => t.appointment_id));
          filteredData = data.filter(a => linkedIds.has(a.id));
        }
      }

      return { data: filteredData, error: null };
    } catch (err) {
      logger.error('[appointments] getAppointments error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Tous les RDV d'un client (passés et futurs), avec leurs technician_ids.
   * Un RDV est rattaché au client directement (client_id) OU via un lead du
   * client (VT posées depuis le pipeline : lead_id seul, sans client_id).
   * @param {Object} params
   * @param {string} params.coreOrgId - ID core.organizations
   * @param {string} params.clientId
   */
  async getClientAppointments({ coreOrgId, clientId }) {
    try {
      const orgId = await getMajordhomeOrgId(coreOrgId);

      const { data: leads, error: leadsError } = await supabase
        .from('majordhome_leads_rdv')
        .select('id')
        .eq('org_id', coreOrgId)
        .eq('client_id', clientId);
      if (leadsError) return { data: null, error: leadsError };

      const leadIds = (leads || []).map((l) => l.id);
      const links = [`client_id.eq.${clientId}`];
      if (leadIds.length > 0) links.push(`lead_id.in.(${leadIds.join(',')})`);

      const { data, error } = await supabase
        .from('majordhome_appointments')
        .select('*')
        .eq('org_id', orgId)
        .or(links.join(','))
        .order('scheduled_date', { ascending: false })
        .order('scheduled_start', { ascending: false });
      if (error) return { data: null, error };
      if (!data?.length) return { data: [], error: null };

      const { data: techLinks, error: techError } = await supabase
        .from('majordhome_appointment_technicians')
        .select('appointment_id, technician_id')
        .in('appointment_id', data.map((a) => a.id));
      if (techError) return { data: null, error: techError };

      const techMap = new Map();
      (techLinks || []).forEach((t) => {
        if (!techMap.has(t.appointment_id)) techMap.set(t.appointment_id, []);
        techMap.get(t.appointment_id).push(t.technician_id);
      });

      return {
        data: data.map((a) => ({ ...a, technician_ids: techMap.get(a.id) || [] })),
        error: null,
      };
    } catch (err) {
      logger.error('[appointments] getClientAppointments error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Récupérer un RDV par ID avec ses techniciens
   */
  async getAppointmentById(appointmentId) {
    if (!appointmentId) throw new Error('[appointments] appointmentId requis');

    try {
      const { data: appointment, error } = await supabase
        .from('majordhome_appointments')
        .select('*')
        .eq('id', appointmentId)
        .single();

      if (error) return { data: null, error };

      // Charger les techniciens assignés
      const { data: technicians } = await supabase
        .from('majordhome_appointment_technicians')
        .select('technician_id')
        .eq('appointment_id', appointmentId);

      return {
        data: {
          ...appointment,
          technician_ids: technicians?.map(t => t.technician_id) || [],
        },
        error: null,
      };
    } catch (err) {
      logger.error('[appointments] getAppointmentById error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Créer un nouveau RDV
   * @param {Object} appointmentData - Données du RDV
   * @param {string} appointmentData.coreOrgId - ID core.organizations
   * @param {string[]} [appointmentData.technicianIds] - IDs techniciens à assigner
   * @param {string|null} [appointmentData.created_by] - Auteur ; absent = utilisateur courant
   *   (résolu ici, pas par l'appelant — un seul pattern pour les 9 points d'entrée).
   */
  async createAppointment({ coreOrgId, technicianIds = [], ...appointmentData }) {
    try {
      const orgId = await getMajordhomeOrgId(coreOrgId);
      const createdBy = appointmentData.created_by ?? (await resolveCurrentUserId());

      // Photo du grand secteur, figée à la création (même découpage que la
      // Programmation). Non bloquant : un échec laisse la valeur fournie (souvent null).
      let grandSecteur = appointmentData.grand_secteur ?? null;
      if (!grandSecteur && (appointmentData.client_id || appointmentData.postal_code)) {
        try {
          const { entretiensService } = await import('@services/entretiens.service');
          // getContractsBySector filtre majordhome_contracts.org_id = org CORE (3c68…),
          // PAS l'org majordhome (orgId, 7825…) utilisée pour l'insert appointment.
          const { byClient, byCp } = await entretiensService.getGrandSecteurMaps(coreOrgId);
          grandSecteur =
            (appointmentData.client_id && byClient.get(appointmentData.client_id)) ||
            (appointmentData.postal_code && byCp.get(String(appointmentData.postal_code).trim())) ||
            null;
        } catch (e) {
          logger.warn('[appointments] grand_secteur snapshot skipped:', e?.message);
        }
      }

      const { data: appointment, error } = await supabase
        .from('majordhome_appointments')
        .insert({
          org_id: orgId,
          ...appointmentData,
          created_by: createdBy,
          // Une seule écriture par secteur, quel que soit l'appelant (« ALBI » = « Albi »).
          grand_secteur: grandSecteur ? normaliserSecteur(grandSecteur) : null,
        })
        .select()
        .single();

      if (error) {
        logger.error('[appointments] createAppointment error:', error);
        return { data: null, error };
      }

      // Assigner les techniciens
      if (technicianIds.length > 0) {
        const techRows = technicianIds.map(techId => ({
          appointment_id: appointment.id,
          technician_id: techId,
          role: technicianIds[0] === techId ? 'lead' : 'assistant',
        }));

        await supabase
          .from('majordhome_appointment_technicians')
          .insert(techRows);
      }

      // Cycle de vie carte <-> RDV : avance la carte liée en « planifié » (forward-only)
      await syncCardStateOnCreate(appointment);

      // Fire-and-forget Google Calendar sync
      googleCalendarService.syncAppointment('create', appointment, {
        technicianIds,
        assignedCommercialId: appointmentData.assigned_commercial_id,
        orgId: coreOrgId,
      }).catch(() => {});

      return { data: { ...appointment, technician_ids: technicianIds }, error: null };
    } catch (err) {
      logger.error('[appointments] createAppointment error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Mettre à jour un RDV
   */
  /**
   * Confirmer un RDV au client (ou retirer la confirmation). Règles : `champsDeConfirmation`
   * (src/lib/confirmationRdv.js) — confirmer fige aussi l'heure d'un RDV adaptable.
   * L'auteur (`client_confirmed_by`) est posé par la base, jamais par l'écran.
   */
  async setClientConfirmation(appointment, confirme) {
    if (!appointment?.id || !appointment?.org_id) throw new Error('[appointments] RDV requis');
    const champs = champsDeConfirmation(appointment, confirme, { adaptable: estTypeAdaptable(appointment.appointment_type) });
    const { data, error } = await supabase
      .from('majordhome_appointments')
      .update({ ...champs, updated_at: new Date().toISOString() })
      .eq('id', appointment.id)
      .eq('org_id', appointment.org_id)
      .select('id, client_confirmed_at, client_confirmed_by, hour_confirmed_at, time_flex_minutes')
      .maybeSingle();
    if (error) {
      logger.error('[appointments] setClientConfirmation error:', error);
      return { data: null, error };
    }
    if (!data) return { data: null, error: new Error('RDV introuvable ou non modifiable') };
    return { data, error: null };
  },

  async updateAppointment(appointmentId, { technicianIds, ...updates }) {
    if (!appointmentId) throw new Error('[appointments] appointmentId requis');

    try {
      const refus = await verifierRdvFacture(appointmentId, updates);
      if (refus) return { data: null, error: refus };

      // Re-planification avec changement de cible (type / liens carte) : lire l'état
      // actuel AVANT l'update pour pouvoir refluer l'ancienne carte après coup.
      // Drag & drop / éditions simples (date, heure, notes) : previous reste null, no-op.
      // Changement de statut : l'ancien statut décide de l'action Google Agenda (rétablir
      // un RDV annulé recrée l'événement, supprimé à l'annulation).
      let previous = null;
      if ('appointment_type' in updates || 'intervention_id' in updates || 'lead_id' in updates || 'chantier_id' in updates || 'status' in updates) {
        const { data: prev } = await supabase
          .from('majordhome_appointments')
          .select('appointment_type, intervention_id, lead_id, chantier_id, status')
          .eq('id', appointmentId)
          .maybeSingle();
        previous = prev || null;
      }

      const { data: appointment, error } = await supabase
        .from('majordhome_appointments')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', appointmentId)
        .select()
        .single();

      if (error) {
        logger.error('[appointments] updateAppointment error:', error);
        return { data: null, error };
      }

      // Sync lead.appointment_date si la date a changé (drag&drop, édition modale)
      if ('scheduled_date' in updates && appointment?.lead_id) {
        leadsService
          .updateLead(appointment.lead_id, { appointment_date: updates.scheduled_date })
          .catch((err) => logger.error('[appointments] sync lead.appointment_date error:', err));
      }

      // Même cascade pour la carte entretien / SAV : sa `scheduled_date` suit le RDV. Sans ça un
      // RDV avancé à la souris laissait la carte à l'ancienne date, et la visite d'entretien
      // (datée de la carte) partait dans le futur (GUILLOU CTR-00127, 2026-10-07).
      if ('scheduled_date' in updates && appointment?.intervention_id) {
        await syncInterventionScheduledDate(appointment.intervention_id);
      }

      // Reflux de la carte liée si le statut du RDV a changé : annulation → entretien
      // en « À planifier » / chantier hors « Planification » ; réactivation → avancée.
      if ('status' in updates) {
        if (['cancelled', 'no_show'].includes(appointment?.status)) {
          await syncCardStateOnDelete(appointment);
        } else if (appointment?.intervention_id) {
          await recomputeEntretienWorkflow(appointment.intervention_id);
        } else if (appointment?.appointment_type === 'installation') {
          await syncCardStateOnCreate(appointment);
        }
      }

      // Changement de cible (re-typage) : reflux de l'ancienne carte entretien si le
      // RDV ne pointe plus dessus, puis avancée forward-only de la nouvelle cible.
      if (previous) {
        const targetChanged =
          previous.appointment_type !== appointment?.appointment_type ||
          previous.intervention_id !== appointment?.intervention_id ||
          previous.lead_id !== appointment?.lead_id ||
          previous.chantier_id !== appointment?.chantier_id;
        if (targetChanged) {
          if (previous.intervention_id && previous.intervention_id !== appointment?.intervention_id) {
            await recomputeEntretienWorkflow(previous.intervention_id);
          }
          await syncCardStateOnCreate(appointment);
        }
      }

      // Mettre à jour les techniciens si fournis
      if (technicianIds !== undefined) {
        // Supprimer les anciens
        await supabase
          .from('majordhome_appointment_technicians')
          .delete()
          .eq('appointment_id', appointmentId);

        // Insérer les nouveaux
        if (technicianIds.length > 0) {
          const techRows = technicianIds.map(techId => ({
            appointment_id: appointmentId,
            technician_id: techId,
            role: technicianIds[0] === techId ? 'lead' : 'assistant',
          }));

          await supabase
            .from('majordhome_appointment_technicians')
            .insert(techRows);
        }
      }

      // Fire-and-forget Google Calendar sync
      // For drag & drop (moveAppointment), technicianIds is undefined — load existing ones
      let syncTechIds = technicianIds;
      if (syncTechIds === undefined) {
        const { data: existingTechs } = await supabase
          .from('majordhome_appointment_technicians')
          .select('technician_id')
          .eq('appointment_id', appointmentId);
        syncTechIds = existingTechs?.map(t => t.technician_id) || [];
      }

      // Annulé (ou absent) : l'événement est retiré de l'agenda Google ; rétabli : recréé
      // (un « update » sur un événement supprimé échoue) ; sinon mis à jour. Un RDV resté
      // annulé n'est pas resynchronisé.
      const inactif = (st) => ['cancelled', 'no_show'].includes(st);
      const actionGoogle = inactif(appointment?.status)
        ? (('status' in updates && !inactif(previous?.status)) ? 'cancel' : null)
        : (('status' in updates && inactif(previous?.status)) ? 'create' : 'update');

      if (actionGoogle) googleCalendarService.syncAppointment(actionGoogle, appointment, {
        technicianIds: syncTechIds,
        assignedCommercialId: updates.assigned_commercial_id || appointment.assigned_commercial_id,
        orgId: appointment.org_id,
      }).catch(() => {});

      return { data: { ...appointment, technician_ids: technicianIds }, error: null };
    } catch (err) {
      logger.error('[appointments] updateAppointment error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Déplacer un RDV (drag & drop FullCalendar).
   * Un déplacement à la main RÉ-ANCRE la tolérance sur la nouvelle heure
   * (`announced_start`) : l'humain vient de décider où le RDV se trouve, sa
   * souplesse joue désormais autour de là — et non autour d'une heure annoncée
   * qu'il vient précisément d'abandonner. La souplesse elle-même ne change pas :
   * figer reste un geste explicite (EventModal), sinon organiser une tournée à
   * la souris figerait tout et viderait « Figer la journée » de son sens.
   */
  async moveAppointment(appointmentId, { scheduled_date, scheduled_start, scheduled_end, duration_minutes }) {
    return this.updateAppointment(appointmentId, {
      scheduled_date,
      scheduled_start,
      scheduled_end,
      duration_minutes,
      ...(scheduled_start ? { announced_start: scheduled_start } : {}),
    });
  },

  /**
   * Annuler un RDV avec un motif (zone « Imprévus » de la fenêtre du RDV).
   * `cancellation_reason` reçoit « Libellé — commentaire » (texteAnnulation) ; le motif est
   * noté au journal des imprévus. Un journal en échec n'annule pas l'annulation : la réponse
   * porte alors `imprevuNonNote: true`, à dire à l'utilisateur.
   * @param {string} appointmentId
   * @param {{ motif: string, commentaire?: string|null }} saisie
   */
  async cancelAppointment(appointmentId, saisie) {
    const verdict = validerImprevu(saisie);
    if (!verdict.ok) return { data: null, error: new Error(verdict.erreur) };
    const { data, error } = await this.updateAppointment(appointmentId, {
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancellation_reason: texteAnnulation(saisie),
    });
    if (error) return { data: null, error };
    const { error: journalErr } = await imprevusService.noter(ligneImprevu({
      kind: 'annulation', rdv: data, motif: saisie.motif, commentaire: saisie.commentaire,
    }));
    return { data: { ...data, imprevuNonNote: !!journalErr }, error: null };
  },

  /**
   * Rétablir un RDV annulé (annulation par erreur). updateAppointment refait avancer la carte
   * liée (reflux 'status') et recrée l'événement Google Agenda supprimé à l'annulation.
   * Le journal d'audit trace le retour à « scheduled » (qui, quand) ; rien au journal des imprévus.
   */
  async restoreAppointment(appointmentId) {
    return this.updateAppointment(appointmentId, {
      status: 'scheduled',
      cancelled_at: null,
      cancellation_reason: null,
    });
  },

  /**
   * Supprimer un RDV
   */
  async deleteAppointment(appointmentId) {
    if (!appointmentId) throw new Error('[appointments] appointmentId requis');

    try {
      const refus = await verifierRdvFacture(appointmentId, null);
      if (refus) return { error: refus };

      // Load appointment + technicians BEFORE deleting (needed for Google Calendar sync)
      const { data: appointment } = await supabase
        .from('majordhome_appointments')
        .select('*')
        .eq('id', appointmentId)
        .single();

      const { data: techs } = await supabase
        .from('majordhome_appointment_technicians')
        .select('technician_id')
        .eq('appointment_id', appointmentId);

      // Load sync records BEFORE delete (CASCADE will remove them)
      const { data: syncRecords } = await supabase
        .from('majordhome_google_calendar_sync')
        .select('user_id, google_event_id, google_calendar_id')
        .eq('appointment_id', appointmentId);

      // Supprimer les techniciens d'abord (FK)
      await supabase
        .from('majordhome_appointment_technicians')
        .delete()
        .eq('appointment_id', appointmentId);

      // Le schéma majordhome n'est pas exposé via PostgREST → passer par la vue publique
      // (auto-updatable car mirror 1:1 de majordhome.appointments, RLS DELETE OK)
      const { error } = await supabase
        .from('majordhome_appointments')
        .delete()
        .eq('id', appointmentId);

      if (error) {
        logger.error('[appointments] deleteAppointment error:', error);
        return { error };
      }

      // Cycle de vie : reflux de la carte entretien en « À planifier » si dernier RDV
      await syncCardStateOnDelete(appointment);

      // Fire-and-forget Google Calendar sync (delete event)
      // Pass sync records since CASCADE already deleted them from DB
      if (appointment && syncRecords?.length) {
        googleCalendarService.syncAppointment('delete', appointment, {
          technicianIds: techs?.map(t => t.technician_id) || [],
          assignedCommercialId: appointment.assigned_commercial_id,
          orgId: appointment.org_id,
          existingSyncRecords: syncRecords,
        }).catch(() => {});
      }

      return { error: null };
    } catch (err) {
      logger.error('[appointments] deleteAppointment error:', err);
      return { error: err };
    }
  },

  // ==========================================================================
  // TEAM MEMBERS
  // ==========================================================================

  /**
   * Récupérer les techniciens de l'organisation
   */
  async getTeamMembers(coreOrgId) {
    try {
      const orgId = await getMajordhomeOrgId(coreOrgId);

      const { data, error } = await supabase
        .from('majordhome_team_members')
        .select('*')
        .eq('org_id', orgId)
        .eq('is_active', true)
        .order('display_name', { ascending: true });

      if (error) {
        logger.error('[appointments] getTeamMembers error:', error);
        return { data: null, error };
      }

      return { data, error: null };
    } catch (err) {
      logger.error('[appointments] getTeamMembers error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Définir la couleur planning d'un membre (calendar_color).
   * Écriture via RPC SECURITY DEFINER org_admin (schéma majordhome non exposé).
   */
  async setTeamMemberColor(teamMemberId, color) {
    try {
      const { error } = await supabase.rpc('team_member_set_calendar_color', {
        p_team_member_id: teamMemberId,
        p_color: color,
      });
      if (error) {
        logger.error('[appointments] setTeamMemberColor error:', error);
        return { error };
      }
      return { error: null };
    } catch (err) {
      logger.error('[appointments] setTeamMemberColor error:', err);
      return { error: err };
    }
  },

  /**
   * Définit le budget de travail journalier et/ou l'inclusion dans l'optimisation
   * des tournées d'un membre (team_members.daily_work_minutes / .include_in_routing).
   *
   * Patch partiel : `dailyWorkMinutes`/`includeInRouting` omis ou `null` laisse le
   * champ correspondant inchangé côté RPC (COALESCE) — un seul appel suffit même
   * si les deux réglages changent en même temps.
   *
   * RPC combinée `team_member_set_routing_settings` (SECURITY DEFINER, org_admin
   * only, anon révoqué — arbitrage tranché le 2026-08-29, remplace les 2 RPC à
   * champ unique proposées puis abandonnées, cf. task-8-9-report.md). Retourne la
   * ligne `{ daily_work_minutes, include_in_routing }` APRÈS écriture — utilisée
   * par le hook pour rafraîchir le cache plutôt que de supposer le succès.
   * `p_daily_work_minutes` hors [60, 1440] lève une erreur Postgres 22023, remontée
   * telle quelle dans `error` (le caller UI la traduit en message compréhensible,
   * jamais affichée brute).
   *
   * Départ / retour (2026-10-14) : `departPoint` / `retourPoint` = `{ label, address, lat, lng }`
   * (omis = inchangé) ; `resetDepart` / `resetRetour` = revenir à l'agence (NULL en base).
   */
  async setTeamMemberRoutingSettings(teamMemberId, {
    dailyWorkMinutes, includeInRouting, departPoint, retourPoint, resetDepart = false, resetRetour = false,
  } = {}) {
    try {
      // Les compétences ne passent plus ici : team_member_skills (type × rôle),
      // via teamSkills.service.js. `p_specialties` est omis (DEFAULT NULL = inchangé)
      // jusqu'à la contraction M2 qui retire le paramètre.
      const { data, error } = await supabase.rpc('team_member_set_routing_settings', {
        p_team_member_id: teamMemberId,
        p_daily_work_minutes: dailyWorkMinutes ?? null,
        p_include_in_routing: includeInRouting ?? null,
        p_depart_point: departPoint ?? null,
        p_retour_point: retourPoint ?? null,
        p_reset_depart: !!resetDepart,
        p_reset_retour: !!resetRetour,
      });
      if (error) {
        logger.error('[appointments] setTeamMemberRoutingSettings error:', error);
        return { error };
      }
      // Fonction RETURNS TABLE → data est un tableau d'1 ligne (valeurs post-écriture).
      const row = Array.isArray(data) ? data[0] : data;
      return { data: row ?? null, error: null };
    } catch (err) {
      logger.error('[appointments] setTeamMemberRoutingSettings error:', err);
      return { error: err };
    }
  },

  /**
   * Garantit la ressource planning (team_member) d'un membre de l'organisation.
   * Idempotent : ne crée que si absente. RPC SECURITY DEFINER org_admin only.
   *
   * @param {Object} params
   * @param {string} params.coreOrgId - core.organizations.id
   * @param {string} params.userId - auth.users.id du membre
   * @param {string} [params.color] - couleur planning souhaitée (#RRGGBB)
   */
  async ensureTeamMemberForUser({ coreOrgId, userId, color = null }) {
    try {
      const { data, error } = await supabase.rpc('team_member_ensure_for_user', {
        p_core_org_id: coreOrgId,
        p_user_id: userId,
        p_color: color,
      });
      if (error) {
        logger.error('[appointments] ensureTeamMemberForUser error:', error);
        return { data: null, error };
      }
      return { data, error: null };
    } catch (err) {
      logger.error('[appointments] ensureTeamMemberForUser error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Récupérer les techniciens assignés à un RDV
   */
  async getAppointmentTechnicians(appointmentId) {
    if (!appointmentId) return { data: [], error: null };

    try {
      const { data, error } = await supabase
        .from('majordhome_appointment_technicians')
        .select(`
          technician_id,
          role,
          confirmed,
          confirmed_at
        `)
        .eq('appointment_id', appointmentId);

      if (error) return { data: null, error };

      return { data: data || [], error: null };
    } catch (err) {
      return { data: null, error: err };
    }
  },

  /**
   * RDV d'un jour donné (enrichis de technician_ids) pour alimenter les colonnes
   * du DayResourceGrid. Filtre org_id, exclut annulés/no_show.
   * NB : la vue majordhome_appointments est un miroir simple (auto-updatable) qui
   * n'agrège PAS les techs — on fait une 2ᵉ requête sur la jointure et on merge
   * (même pattern que useAppointments / getAppointmentById).
   */
  async getTeamDayAvailability({ coreOrgId, date }) {
    try {
      const orgId = await getMajordhomeOrgId(coreOrgId);
      const { data, error } = await supabase
        .from('majordhome_appointments')
        .select('id, subject, appointment_type, scheduled_date, scheduled_start, scheduled_end, duration_minutes, status, client_name, client_first_name, assigned_commercial_id, target_invoiced, hour_confirmed_at')
        .eq('org_id', orgId)
        .eq('scheduled_date', date)
        .not('status', 'in', '(cancelled,no_show)')
        .order('scheduled_start', { ascending: true });
      if (error) { logger.error('[appointments] getTeamDayAvailability error:', error); return { data: null, error }; }

      const rows = data || [];
      if (rows.length === 0) return { data: [], error: null };

      // Techniciens par RDV via la table de jointure, puis merge en technician_ids[].
      const ids = rows.map(r => r.id);
      const { data: techLinks } = await supabase
        .from('majordhome_appointment_technicians')
        .select('appointment_id, technician_id')
        .in('appointment_id', ids);
      const byAppt = new Map();
      (techLinks || []).forEach(t => {
        const arr = byAppt.get(t.appointment_id) || [];
        arr.push(t.technician_id);
        byAppt.set(t.appointment_id, arr);
      });
      const enriched = rows.map(r => ({ ...r, technician_ids: byAppt.get(r.id) || [] }));
      return { data: enriched, error: null };
    } catch (err) {
      logger.error('[appointments] getTeamDayAvailability error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Crée N appointments (1 par créneau) en réutilisant createAppointment
   * (donc même syncCardStateOnCreate + sync Google par appointment).
   * slots[] = [{ date, startTime, endTime, duration, technicianIds, subject?, notes?, timeFlexMinutes? }]
   *   timeFlexMinutes : souplesse (0 figé / 15 / 30 / 240 demi-journée) ; absent = défaut d'org (NULL en base).
   *   0 ⇒ hour_confirmed_at = maintenant (l'heure est annoncée ferme au client).
   * shared = { coreOrgId, appointment_type, lead_id?, chantier_id?, intervention_id?, client_id?,
   *            client_name?, client_first_name?, client_phone?, client_email?,
   *            address?, city?, postal_code?, assigned_commercial_id?, description?, subjectPrefix? }
   * Retourne { data: [appointments...], error } — error = 1ère erreur rencontrée (best-effort, ne rollback pas les précédents).
   */
  async createAppointmentBatch(slots, shared) {
    const created = [];
    // Auteur résolu UNE fois pour tous les slots (évite N appels auth.getUser()).
    const createdBy = await resolveCurrentUserId();
    for (const slot of slots) {
      const { data, error } = await this.createAppointment({
        coreOrgId: shared.coreOrgId,
        technicianIds: slot.technicianIds || [],
        created_by: createdBy,
        appointment_type: shared.appointment_type,
        subject: slot.subject || shared.subjectPrefix || null,
        scheduled_date: slot.date,
        scheduled_start: slot.startTime,
        scheduled_end: slot.endTime || null,
        duration_minutes: slot.duration || 60,
        lead_id: shared.lead_id || null,
        chantier_id: shared.chantier_id || null,
        intervention_id: shared.intervention_id || null,
        client_id: shared.client_id || null,
        client_name: shared.client_name || null,
        client_first_name: shared.client_first_name || null,
        client_phone: shared.client_phone || null,
        client_email: shared.client_email || null,
        address: shared.address || null,
        city: shared.city || null,
        postal_code: shared.postal_code || null,
        assigned_commercial_id: shared.assigned_commercial_id || null,
        description: shared.description || null,
        status: 'scheduled',
        priority: 'normal',
        internal_notes: slot.notes || null,
        time_flex_minutes: slot.timeFlexMinutes ?? null,
        hour_confirmed_at: slot.timeFlexMinutes === 0 ? new Date().toISOString() : null,
        // Ancre de la tolérance : l'heure dite au client à la pose. Les décalages
        // successifs restent dans « announced ± souplesse », pas dans « courante ± ».
        announced_start: slot.startTime,
      });
      if (error) return { data: created, error };
      created.push(data);
    }
    return { data: created, error: null };
  },

  /**
   * Retire UN technicien d'un RDV (annulation ressource, pas de trace conservée).
   * Le RDV reste actif → pas de reflux de carte (has_active_rdv inchangé).
   * Re-sync Google pour refléter le retrait.
   */
  async removeAppointmentTechnician(appointmentId, technicianId) {
    if (!appointmentId || !technicianId) throw new Error('[appointments] appointmentId & technicianId requis');
    try {
      const { error } = await supabase
        .from('majordhome_appointment_technicians')
        .delete()
        .eq('appointment_id', appointmentId)
        .eq('technician_id', technicianId);
      if (error) { logger.error('[appointments] removeAppointmentTechnician error:', error); return { error }; }

      // Re-sync Google avec la liste de techs restante (fire-and-forget).
      const { data: appointment } = await supabase
        .from('majordhome_appointments').select('*').eq('id', appointmentId).maybeSingle();
      const { data: remaining } = await supabase
        .from('majordhome_appointment_technicians').select('technician_id').eq('appointment_id', appointmentId);
      if (appointment) {
        googleCalendarService.syncAppointment('update', appointment, {
          technicianIds: remaining?.map(t => t.technician_id) || [],
          assignedCommercialId: appointment.assigned_commercial_id,
          orgId: appointment.org_id,
        }).catch(() => {});
      }
      return { error: null };
    } catch (err) {
      logger.error('[appointments] removeAppointmentTechnician error:', err);
      return { error: err };
    }
  },

  // ==========================================================================
  // HELPERS - Conversion FullCalendar
  // ==========================================================================

  /**
   * Convertit un appointment DB → event FullCalendar.
   * @param {Object} appointment
   * @param {Object} [opts]
   * @param {string} [opts.color] couleur résolue par personne (cf. resolveAppointmentColor
   *   dans planningEvents). Si absente → fallback couleur du type (rétro-compat).
   * @param {string} [opts.idSuffix] rend l'event unique quand un RDV est découpé en
   *   plusieurs blocs (1 par technicien). L'id réel du RDV reste dans extendedProps.id.
   */
  toCalendarEvent(appointment, { color, idSuffix, adaptable = false, provisoire = false, devisFait = false } = {}) {
    const typeConfig = getAppointmentTypeConfig(appointment.appointment_type);

    // Construire les datetimes ISO
    const startStr = `${appointment.scheduled_date}T${appointment.scheduled_start}`;
    const endStr = appointment.scheduled_end
      ? `${appointment.scheduled_date}T${appointment.scheduled_end}`
      : null;

    // Couleur par personne (calculée par le hook), fallback type si non fournie.
    const eventColor = color || typeConfig.color;

    return {
      id: idSuffix ? `${appointment.id}__${idSuffix}` : appointment.id,
      title: appointment.subject || `${typeConfig.label} - ${[appointment.client_name, appointment.client_first_name].filter(Boolean).join(' ')}`,
      start: startStr,
      end: endStr,
      backgroundColor: eventColor,
      borderColor: eventColor,
      textColor: '#FFFFFF',
      // Souplesse : un RDV adaptable est dessiné en pointillé (heure provisoire),
      // la bande de tolérance est un événement de fond séparé (useAppointments).
      // Congés : hachuré (couleur de la personne conservée, ce n'est pas du travail).
      // Pose provisoire (appros du chantier non reçues) : hachuré aussi, autre angle.
      // Visite technique dont le devis Pennylane est rattaché au lead : encadré noir.
      // Annulé : ni déplaçable ni étirable (« Rétablir le RDV » passe par sa fenêtre). Couleur
      // inchangée (personne, ou violet facturé) : le texte barré et le repère disent l'annulation.
      ...(appointment.status === 'cancelled' ? { startEditable: false, durationEditable: false } : {}),
      classNames: [
        ...(appointment.status === 'cancelled' ? ['mdh-annule'] : []),
        ...(adaptable ? ['mdh-flex'] : []),
        ...(appointment.appointment_type === 'leave' ? ['mdh-leave'] : []),
        ...(provisoire ? ['mdh-provisional'] : []),
        ...(devisFait ? ['mdh-quoted'] : []),
      ],
      extendedProps: {
        ...appointment,
        typeConfig,
        adaptable,
        provisoire,
        devisFait,
      },
    };
  },
};

export default appointmentsService;
