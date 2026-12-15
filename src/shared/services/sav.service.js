/**
 * sav.service.js - Majord'home Artisan
 * ============================================================================
 * Service de gestion du workflow Entretien & SAV (Kanban unifié).
 *
 * Un entretien = intervention type 'entretien' (visite annuelle contrat)
 * Un SAV = intervention type 'sav' (demande réparation client)
 *
 * Utilise la vue publique majordhome_entretien_sav pour les lectures.
 * Écritures via la vue auto-updatable majordhome_interventions.
 *
 * @version 1.0.0 - Sprint 8 Entretien & SAV
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { withErrorHandling, getMajordhomeOrgId } from '@/lib/serviceHelpers';
import { isMobileFR } from '@/lib/phoneUtils';
import { entretiensService, releaseOrphanEntretienCard, getPlannedContractIds } from './entretiens.service';
import { logger } from '@lib/logger';
import { fetchAllPages } from '@/lib/postgrestUtils';
import { buildRappelRdvVars } from '@/lib/smsCampaigns';
import { compterProgrammation } from '@/lib/entretienVisitStatus';
import { minutesVersHeure as minutesVersHHMM, minutesDepuisMinuit } from '@/lib/tournee/arrets.js';
import { aujourdhuiIso } from '@/lib/datesFr';

const STATUTS_CLOS = ['cancelled', 'completed', 'no_show'];

/**
 * Glisse les voisins adaptables d'une proposition de créneau, chacun relu en
 * base juste avant l'écriture. Refuse (`decalage_refuse`) dès que le voisin ne
 * correspond plus à ce que le moteur a vu : heure différente, figé entre-temps,
 * souplesse modifiée, RDV clos. La durée vient de la proposition, sinon de la
 * base (jamais d'heure de fin devinée).
 * @returns {Promise<{ faits: Array<{id, scheduled_start, scheduled_end}>, error: object|null }>}
 *   `faits` = décalages déjà écrits (pour les annuler si la suite échoue)
 */
export async function decalerVoisins(appointmentsService, decalages) {
  const faits = [];
  for (const d of decalages || []) {
    if (!d?.id || d.debutMinutesApres == null) continue;
    const refus = (raison) => ({ faits, error: { message: 'decalage_refuse', detail: d.label || d.id, raison } });
    const { data: voisin, error: lireErr } = await supabase
      .from('majordhome_appointments')
      .select('id, scheduled_start, scheduled_end, duration_minutes, time_flex_minutes, hour_confirmed_at, status')
      .eq('id', d.id)
      .maybeSingle();
    if (lireErr || !voisin) return refus('introuvable');
    if (STATUTS_CLOS.includes(voisin.status) || voisin.hour_confirmed_at || voisin.time_flex_minutes === 0) return refus('fige');
    if (minutesDepuisMinuit(voisin.scheduled_start) !== d.debutMinutesAvant) return refus('deplace');
    // NULL = défaut d'org = celui que le moteur a appliqué ; une souplesse posée
    // explicitement depuis la proposition doit lui correspondre.
    const flexAttendu = d.tolerance?.flex;
    if (flexAttendu != null && (voisin.time_flex_minutes ?? flexAttendu) !== flexAttendu) return refus('souplesse_modifiee');
    const duree = d.dureeMinutes ?? voisin.duration_minutes ?? null;
    const { error: decErr } = await appointmentsService.updateAppointment(d.id, {
      scheduled_start: minutesVersHHMM(d.debutMinutesApres),
      ...(duree ? { scheduled_end: minutesVersHHMM(d.debutMinutesApres + duree) } : {}),
    });
    if (decErr) {
      logger.error('[sav] scheduleEntretien décalage refusé', decErr);
      return refus('ecriture');
    }
    faits.push({ id: voisin.id, scheduled_start: voisin.scheduled_start, scheduled_end: voisin.scheduled_end });
  }
  return { faits, error: null };
}

/** Remet les voisins glissés à leur heure d'origine (au mieux : une erreur ici se logue, elle ne masque pas la cause). */
export async function annulerDecalages(appointmentsService, faits) {
  for (const f of faits || []) {
    const { error } = await appointmentsService.updateAppointment(f.id, { scheduled_start: f.scheduled_start, scheduled_end: f.scheduled_end });
    if (error) logger.error('[sav] scheduleEntretien : retour du voisin impossible', { id: f.id, error });
  }
}

// ============================================================================
// CONSTANTES — STATUTS & TRANSITIONS
// ============================================================================

export const ENTRETIEN_STATUSES = [
  { value: 'demande_contrat', label: 'Demande de contrat', color: '#06B6D4', display_order: 0 },
  { value: 'a_planifier', label: 'À planifier', color: '#3B82F6', display_order: 1 },
  { value: 'planifie',    label: 'Planifié',    color: '#8B5CF6', display_order: 2 },
  { value: 'realise',     label: 'Réalisé',     color: '#10B981', display_order: 3 },
  { value: 'facture',     label: 'Facturé',     color: '#6366F1', display_order: 4 },
];

export const SAV_STATUSES = [
  { value: 'demande',            label: 'Demande',           color: '#EF4444', display_order: 1 },
  { value: 'pieces_commandees',  label: 'Pièces commandées', color: '#F59E0B', display_order: 2 },
  { value: 'devis_envoye',       label: 'Devis envoyé',      color: '#3B82F6', display_order: 3 },
  { value: 'planifie',           label: 'Planifié',          color: '#8B5CF6', display_order: 4 },
  { value: 'realise',            label: 'Réalisé',           color: '#10B981', display_order: 5 },
];

/**
 * Colonnes Kanban unifiées (entretien + SAV)
 * Les cartes entretien n'apparaissent que dans : a_planifier, planifie, realise
 * Les cartes SAV apparaissent dans toutes les colonnes
 */
/** Colonne « Encaissé » du kanban : cartes encaissées touchées depuis ce nombre de jours. */
export const ENCAISSEES_DEPUIS_JOURS = 30;

export const KANBAN_COLUMNS = [
  { value: 'demande',           label: 'Demande SAV',       color: '#EF4444', types: ['sav'] },
  { value: 'devis_envoye',      label: 'Devis envoyé',      color: '#3B82F6', types: ['sav'] },
  { value: 'pieces_commandees', label: 'Pièces commandées', color: '#F59E0B', types: ['sav'] },
  { value: 'demande_contrat',   label: 'Demande de contrat', color: '#06B6D4', types: ['entretien'] },
  { value: 'a_planifier',       label: 'À planifier',       color: '#3B82F6', types: ['entretien', 'sav'] },
  { value: 'planifie',          label: 'Planifié',          color: '#8B5CF6', types: ['entretien', 'sav'] },
  { value: 'realise',           label: 'Réalisé',           color: '#10B981', types: ['entretien', 'sav'] },
  // Filet (Eric 2026-11-23) : une carte encaissée ne disparaît plus, elle se range ici
  // (repliée par défaut) et se ramène en Réalisé par glisser-déposer.
  { value: 'facture',           label: 'Encaissé',          color: '#64748B', types: ['entretien', 'sav'] },
];

const ENTRETIEN_TRANSITIONS = {
  // demande_contrat : carte en attente de contrat signé — non planifiable.
  // Bascule auto vers a_planifier quand le contrat passe active (trigger DB
  // trg_contract_activation_promote_cards), ou manuelle (drag / bouton modale).
  demande_contrat: ['a_planifier'],
  a_planifier: ['planifie'],
  planifie:    ['realise', 'a_planifier'],
  realise:     ['facture'],
  facture:     ['realise'],
};

// Une demande se planifie à toute étape (Eric 2026-12-12 : « impossible de poser un RDV
// facilement ») : devis en attente ou pièces pas commandées n'empêchent pas de dater le passage.
const SAV_TRANSITIONS = {
  demande:           ['devis_envoye', 'pieces_commandees', 'a_planifier', 'planifie'],
  devis_envoye:      ['pieces_commandees', 'demande', 'planifie'],
  pieces_commandees: ['a_planifier', 'planifie', 'devis_envoye'],
  a_planifier:       ['planifie'],
  planifie:          ['realise', 'a_planifier'],
  realise:           ['facture'],
  facture:           ['realise'],
};

export const PARTS_ORDER_STATUSES = [
  { value: 'commande',    label: 'Commandé' },
  { value: 'recu',        label: 'Reçu' },
];

export const DEVIS_STATUSES = [
  { value: 'envoye',  label: 'Envoyé' },
  { value: 'accepte', label: 'Accepté' },
  { value: 'refuse',  label: 'Refusé' },
];

// ============================================================================
// HELPERS
// ============================================================================

export function getStatusConfig(type, status) {
  const list = type === 'sav' ? SAV_STATUSES : ENTRETIEN_STATUSES;
  return list.find(s => s.value === status) || list[0];
}

export function getTransitions(type, currentStatus) {
  const map = type === 'sav' ? SAV_TRANSITIONS : ENTRETIEN_TRANSITIONS;
  return map[currentStatus] || [];
}

// ============================================================================
// HELPER INTERNE — Auto-clôture du parent quand tous les enfants sont done
// ============================================================================

/**
 * Vérifie si tous les enfants d'un parent sont en `realise` (rempli ou néant)
 * et déclenche `completeParentEntretien` le cas échéant.
 * Récupère l'org_id (core) via la vue `majordhome_entretien_sav`.
 * Remonte l'échec de la clôture (visite non enregistrée) : l'avaler reproduisait
 * « Réalisé sans visite » en silence (DUBREUIL CTR-00036, 2026-09-10).
 * @returns {Promise<{ error: any }>}
 */
async function maybeCompleteParent(parentId, { visitDate } = {}) {
  const { data: parentRow } = await supabase
    .from('majordhome_entretien_sav')
    .select('id, org_id, workflow_status, client_id, contract_id, effective_contract_id, scheduled_date, technician_id, technician_name, created_by')
    .eq('id', parentId)
    .maybeSingle();

  if (!parentRow || !parentRow.org_id) return { error: null };
  // Parent déjà clôturé (reprise d'un certificat, ou clôture précédente dont la visite a été
  // REFUSÉE — GUILLOU CTR-00127, 2026-10-07 : le parent était passé « Réalisé » mais la
  // visite datée du RDV (09/10, futur) avait été rejetée par le garde-fou DB ; au second
  // passage on sautait tout et la carte restait « Réalisé sans visite ») : on ne redéclenche
  // pas la clôture, mais la visite de l'année DOIT exister.
  if (parentRow.workflow_status === 'realise' || parentRow.workflow_status === 'facture') {
    return ensureRootVisit({ ...parentRow, contract_id: parentRow.effective_contract_id || parentRow.contract_id }, parentRow.org_id, { visitDate });
  }

  const { error } = await savService.completeParentEntretien(parentId, parentRow.org_id, undefined, { visitDate });
  return { error: error || null };
}

/**
 * Date de visite acceptable par la base : le garde-fou `maintenance_visits` refuse une date
 * future (migration 20260928_1). La date du certificat prime ; sans elle, la date du RDV,
 * bornée à aujourd'hui.
 * @param {string|null|undefined} d
 * @returns {string} YYYY-MM-DD
 */
function visitDateBornee(d) {
  const today = aujourdhuiIso();
  if (!d) return today;
  const iso = String(d).slice(0, 10);
  return iso > today ? today : iso;
}

/**
 * Garantit la visite « completed » de l'année courante sur une racine déjà close.
 * @param {{ id: string, contract_id?: string|null, client_id?: string|null, scheduled_date?: string|null }} root
 * @param {string} orgId - org core
 * @returns {Promise<{ error: any }>}
 */
async function ensureRootVisit(root, orgId, { visitDate } = {}) {
  const contractId = await resolveRootContractId(root, orgId);
  if (!contractId) return { error: new Error('la carte n’est liée à aucun contrat actif') };
  const { data: existing, error: readError } = await supabase
    .from('majordhome_maintenance_visits')
    .select('id')
    .eq('contract_id', contractId)
    .eq('visit_year', new Date().getFullYear())
    .eq('status', 'completed')
    .maybeSingle();
  if (readError) return { error: readError };
  if (existing?.id) return { error: null };
  return recordRootVisit({ ...root, contract_id: contractId }, orgId, { visitDate: visitDateBornee(visitDate || root.scheduled_date) });
}

/**
 * Contrat d'une carte entretien racine. Une carte posée pendant que le contrat du client
 * était résilié naît sans `contract_id` (carte « dégradée » d'`ensureEntretienCard`) : on la
 * rattache au contrat ACTIF du client (1 contrat par client, `contracts_client_id_key`)
 * avant d'enregistrer la visite — sinon aucune visite n'est possible. La réactivation d'un
 * contrat rattache aussi ces cartes côté DB (migration 20260928_3).
 * @param {{ id: string, contract_id?: string|null, client_id?: string|null }} root
 * @param {string} orgId - org core
 * @returns {Promise<string|null>} contract_id, ou null si le client n'a pas de contrat actif
 */
async function resolveRootContractId(root, orgId) {
  if (root.contract_id) return root.contract_id;
  if (!root.client_id || !orgId) return null;
  const { data: contract, error } = await supabase
    .from('majordhome_contracts')
    .select('id')
    .eq('org_id', orgId)
    .eq('client_id', root.client_id)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw error;
  if (!contract?.id) return null;
  const { error: upErr } = await supabase
    .from('majordhome_interventions')
    .update({ contract_id: contract.id })
    .eq('id', root.id);
  if (upErr) throw upErr;
  return contract.id;
}

/**
 * Org CORE d'une intervention racine (vue `majordhome_entretien_sav`,
 * `org_id = project_org_id(project_id)`). Requis par `recordVisit`.
 */
async function getCoreOrgIdForRoot(rootId) {
  const { data } = await supabase
    .from('majordhome_entretien_sav')
    .select('org_id')
    .eq('id', rootId)
    .maybeSingle();
  return data?.org_id || null;
}

/**
 * Enregistre la visite annuelle d'un entretien racine (chaînage `maintenance_visits`).
 * Le trigger `sync_intervention_from_visit` pose ensuite `report_date` / `scheduled_date`
 * sur la racine. Sans cette écriture la carte est « Réalisé » mais le contrat reste
 * candidat Programmation / Tournées / SMS de rappel (`current_year_visit_status` NULL)
 * et « Dernier entretien » ne bouge pas — vécu sur 28 cartes entre le 18/06 et le
 * 11/09/2026 (wizard ouvert sur le parent depuis le RDV planning).
 * @returns {Promise<{ error: any }>}
 */
async function recordRootVisit(root, orgId, { visitDate, notes } = {}) {
  const { error } = await entretiensService.recordVisit({
    contractId: root.contract_id,
    orgId,
    year: new Date().getFullYear(),
    visitDate,
    status: 'completed',
    technicianId: root.technician_id,
    technicianName: root.technician_name,
    notes: notes || null,
    userId: root.created_by,
  });
  return { error: error || null };
}

/**
 * Envoi d'un SMS/WhatsApp transactionnel via l'edge `sms-send`.
 *
 * Remplace les webhooks N8N `VITE_N8N_WEBHOOK_SMS_*` (2026-08-11). Un workflow
 * N8N ne sait pas être multi-client : numéro d'expéditeur, texte et clés y sont
 * posés en dur, et il écrivait dans `sms_logs` par SQL brut sur une connexion
 * partagée qui contourne la RLS. L'edge résout l'org depuis le jeton de
 * l'utilisateur et lit l'identité d'expéditeur + les gabarits dans
 * `core.organizations.settings.sms`.
 *
 * ⚠ Le « timeout = succès » des webhooks N8N a été RETIRÉ, volontairement.
 * Il se justifiait parce que N8N traitait en arrière-plan : la requête pouvait
 * expirer alors que l'envoi partait. L'edge, elle, est synchrone — et surtout
 * elle écrit la trace AVANT d'appeler Twilio. Un échec est donc un vrai échec,
 * et l'état réel reste lisible dans `sms_logs`. Annoncer un succès qu'on n'a
 * pas constaté est exactement ce qu'on cherche à supprimer partout ailleurs.
 */
async function invokeSmsSend(body) {
  const { data, error } = await supabase.functions.invoke('sms-send', { body });
  if (!error) return { data, error: null };

  // supabase-js enveloppe les réponses non-2xx : le détail est dans le contexte.
  let detail = error.message;
  try {
    const payload = await error.context?.json?.();
    if (payload?.error) detail = payload.error;
  } catch {
    // Corps non-JSON : on garde le message brut plutôt que de le masquer.
  }
  return { data: null, error: new Error(detail) };
}

// ============================================================================
// SERVICE PRINCIPAL
// ============================================================================

export const savService = {
  // ==========================================================================
  // LECTURE
  // ==========================================================================

  /**
   * Cartes du kanban Entretien & SAV : toutes les cartes en cours (lues en entier,
   * page par page) + les cartes encaissées touchées depuis `encaisseesDepuisJours` jours
   * (colonne « Encaissé », le filet pour revenir en arrière).
   * Avant le 2026-11-23 : `limit(300)` sur 392 cartes — les plus anciennes, dont des
   * cartes « Réalisé », manquaient sans rien dire.
   */
  async getEntretiensSAV({ orgId, encaisseesDepuisJours = ENCAISSEES_DEPUIS_JOURS }) {
    if (!orgId) throw new Error('[sav] orgId requis');

    try {
      const depuis = new Date(Date.now() - encaisseesDepuisJours * 86_400_000).toISOString();
      const lire = (filtrer) => fetchAllPages((from, to) => filtrer(
        supabase.from('majordhome_entretien_sav').select('*').eq('org_id', orgId),
      ).order('created_at', { ascending: false }).order('id').range(from, to));

      const [enCours, encaissees] = await Promise.all([
        lire((q) => q.or('workflow_status.is.null,workflow_status.neq.facture')),
        lire((q) => q.eq('workflow_status', 'facture').gte('updated_at', depuis)),
      ]);
      return { data: [...enCours, ...encaissees], error: null };
    } catch (err) {
      logger.error('[sav] getEntretiensSAV error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Stats dashboard : compteurs par type et statut
   */
  async getStats(orgId) {
    if (!orgId) throw new Error('[sav] orgId requis');

    try {
      // 1) Contrats actifs avec statut visite année en cours (lus en entier : PostgREST
      //    plafonne à 1 000 lignes sans le dire)
      let contracts;
      try {
        contracts = await fetchAllPages((from, to) => supabase
          .from('majordhome_contracts')
          .select('id, current_year_visit_status, amount')
          .eq('org_id', orgId)
          .eq('status', 'active')
          .order('id')
          .range(from, to));
      } catch (contractsError) {
        logger.error('[sav] getStats contracts error:', contractsError);
        return { data: null, error: contractsError };
      }

      // 2) SAV du kanban + contrats qui ont une carte d'entretien ouverte (seule définition :
      //    getPlannedContractIds, la même que l'outil de Programmation).
      const [{ data: savs, error: intError }, { data: plannedIds, error: plannedError }] = await Promise.all([
        supabase.from('majordhome_entretien_sav').select('workflow_status').eq('org_id', orgId).eq('intervention_type', 'sav'),
        getPlannedContractIds({ orgId }),
      ]);
      if (intError || plannedError) {
        logger.error('[sav] getStats interventions error:', intError || plannedError);
        return { data: null, error: intError || plannedError };
      }
      const savCount = (savs || []).length;
      const savParStatut = (statut) => (savs || []).filter((x) => x.workflow_status === statut).length;

      // Partition unique (Eric 2026-11-23 : l'en-tête disait 161, la Programmation 193) :
      // réalisé · refusé · planifié · à planifier — compterProgrammation.
      const compte = compterProgrammation(contracts || [], plannedIds);

      // Contrats en attente (status = 'pending')
      const { count: contratsEnAttente } = await supabase
        .from('majordhome_contracts')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', orgId)
        .eq('status', 'pending');

      const stats = {
        entretien_a_faire: compte.aPlanifier,      // Contrats à planifier : rien de fait, rien d'ouvert (refus exclus)
        entretien_reste_a_faire: compte.resteAFaire, // À planifier + déjà planifiés
        entretien_refuse: compte.refuses,          // Contrats dont le client a refusé l'entretien de l'année
        entretien_planifie: compte.planifies,      // Contrats dont l'entretien a une carte ouverte (posée ou à poser)
        entretien_realise: compte.realises,        // Contrats avec visite complétée cette année
        sav_en_cours: savCount,                    // Nombre total de SAV gérés cette année
        sav_demande: savParStatut('demande'),      // Lus par le Dashboard des entretiens (absents
        sav_devis_envoye: savParStatut('devis_envoye'), // du service jusqu'au 2026-11-23 : toujours 0)
        sav_pieces_commandees: savParStatut('pieces_commandees'),
        ca_a_faire: compte.caAPlanifier,           // CA théorique des entretiens à planifier
        ca_realise: compte.caRealise,              // CA théorique des entretiens réalisés
        contrats_en_attente: contratsEnAttente || 0, // Contrats en statut pending
      };

      return { data: stats, error: null };
    } catch (err) {
      logger.error('[sav] getStats error:', err);
      return { data: null, error: err };
    }
  },

  // ==========================================================================
  // CRÉATION
  // ==========================================================================

  /**
   * Créer un entretien (visite annuelle programmée depuis un contrat)
   * projectId est obligatoire (NOT NULL + RLS via projects.org_id)
   * Anti-doublon : refuse si un entretien actif (non réalisé) existe déjà pour ce contrat
   */
  async createEntretien({ orgId, clientId, contractId, projectId, scheduledDate, createdBy, workflowStatus = 'a_planifier' }) {
    if (!orgId || !clientId || !projectId) {
      throw new Error('[sav] orgId, clientId et projectId requis');
    }

    try {
      // Anti-doublon : vérifier s'il existe déjà un entretien non réalisé pour ce contrat
      if (contractId) {
        const { data: existing } = await supabase
          .from('majordhome_entretien_sav')
          .select('id, workflow_status')
          .eq('contract_id', contractId)
          .eq('intervention_type', 'entretien')
          .neq('workflow_status', 'realise')
          .limit(1);

        if (existing && existing.length > 0) {
          logger.warn('[sav] createEntretien: entretien actif déjà existant pour contrat', contractId);
          return { data: null, error: { message: 'Un entretien est déjà en cours pour ce contrat' } };
        }
      }

      const { data, error } = await supabase
        .from('majordhome_interventions')
        .insert({
          project_id: projectId,
          client_id: clientId,
          contract_id: contractId || null,
          intervention_type: 'entretien',
          workflow_status: workflowStatus,
          scheduled_date: scheduledDate || null,
          status: 'scheduled',
          created_by: createdBy || null,
          tags: ['Contrat'],
        })
        .select()
        .single();

      if (error) {
        logger.error('[sav] createEntretien error:', error);
        return { data: null, error };
      }

      return { data, error: null };
    } catch (err) {
      logger.error('[sav] createEntretien error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * "Ranger" une carte entretien : supprime l'intervention (et ses enfants).
   * Les RDV liés sont déliés automatiquement (FK appointments.intervention_id ON DELETE SET NULL).
   * Usage : déclutter la colonne "À planifier" (le contrat redevient planifiable dans le secteur).
   */
  async deleteEntretienCard(interventionId) {
    if (!interventionId) throw new Error('[sav] interventionId requis');
    try {
      // Enfants éventuels (certificats par équipement) d'abord
      await supabase
        .from('majordhome_interventions')
        .delete()
        .eq('parent_id', interventionId)
        .neq('intervention_type', 'sav');

      // Entretien seulement : une demande SAV porte description, urgence, devis et pièces, elle
      // ne se « range » pas (recette 2026-12-12) — elle s'annule, avec confirmation.
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .delete()
        .eq('id', interventionId)
        .neq('intervention_type', 'sav')
        .select('id');

      if (error) {
        logger.error('[sav] deleteEntretienCard error:', error);
        return { error };
      }
      // Un refus de la base (droits) n'est pas une erreur PostgREST : 0 ligne supprimée.
      if (!data?.length) return { error: { code: 'non_supprimee', message: 'Carte non supprimée' } };
      return { error: null };
    } catch (err) {
      logger.error('[sav] deleteEntretienCard error:', err);
      return { error: err };
    }
  },

  /**
   * Créer un SAV (demande de réparation)
   * projectId est obligatoire (NOT NULL + RLS via projects.org_id)
   */
  /**
   * « Annuler la demande » SAV (org_admin : la policy DELETE d'`interventions` lui est réservée).
   * Refusée tant qu'un RDV actif y est rattaché (déplanifier d'abord : le RDV disparaîtrait sans
   * carte) ; un devis fléché reste chez le client, détaché de la carte (FK SET NULL).
   * Le nombre de lignes supprimées est vérifié : un refus RLS n'est pas une erreur PostgREST.
   * @param {string} interventionId
   * @returns {Promise<{ data: { deleted: true } | null, error: { code: 'rdv_actif'|'lie'|'non_autorise'|'erreur', cause?: unknown } | null }>}
   */
  async annulerDemandeSav(interventionId) {
    const { count, error: rdvErr } = await supabase
      .from('majordhome_appointments')
      .select('id', { count: 'exact', head: true })
      .eq('intervention_id', interventionId)
      .not('status', 'in', '(cancelled,no_show)');
    if (rdvErr) return { data: null, error: { code: 'erreur', cause: rdvErr } };
    if (count > 0) return { data: null, error: { code: 'rdv_actif' } };

    const { data, error } = await supabase
      .from('majordhome_interventions')
      .delete()
      .eq('id', interventionId)
      .eq('intervention_type', 'sav')
      .select('id');
    if (error) {
      logger.error('[sav] annulerDemandeSav error:', error);
      return { data: null, error: { code: error.code === '23503' ? 'lie' : 'erreur', cause: error } };
    }
    if (!data?.length) return { data: null, error: { code: 'non_autorise' } };
    return { data: { deleted: true }, error: null };
  },

  /**
   * Une carte du kanban Entretiens & SAV (ligne de la vue), pour l'ouvrir juste après sa création.
   * @param {string} interventionId
   * @returns {Promise<{ data: object|null, error: unknown }>}
   */
  async getCardById(interventionId) {
    const { data, error } = await supabase
      .from('majordhome_entretien_sav')
      .select('*')
      .eq('id', interventionId)
      .maybeSingle();
    return { data: data || null, error };
  },

  /**
   * Demande SAV ouverte du client (carte parent non réalisée ni facturée), la plus récente —
   * même règle anti-doublon que `ensureEntretienCard`. Sert au RDV SAV du planning : une
   * demande en cours reçoit le RDV, sinon on fait d'abord décrire la nouvelle demande.
   * @param {string} clientId
   * @returns {Promise<{ data: string|null, error: unknown }>}
   */
  async getOpenSavCardId(clientId) {
    const { data, error } = await supabase
      .from('majordhome_interventions')
      .select('id')
      .eq('client_id', clientId)
      .eq('intervention_type', 'sav')
      .is('parent_id', null)
      .not('workflow_status', 'in', '(realise,facture)')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return { data: data?.id || null, error };
  },

  async createSAV({ orgId, clientId, contractId, projectId, savDescription, savOrigin, createdBy, sourceCertificatId = null, equipmentId = null, savUrgency = null }) {
    if (!orgId || !clientId || !projectId) {
      throw new Error('[sav] orgId, clientId et projectId requis');
    }

    try {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .insert({
          project_id: projectId,
          client_id: clientId,
          contract_id: contractId || null,
          equipment_id: equipmentId || null,
          intervention_type: 'sav',
          workflow_status: 'demande',
          scheduled_date: null,
          sav_description: savDescription || null,
          sav_origin: savOrigin || 'appel_client',
          // Degré d'urgence (src/lib/savUrgency.js) : NULL = non renseigné, lu « normal ».
          sav_urgency: savUrgency || null,
          // Demande ouverte depuis un certificat « Devis à établir » : index unique en base,
          // un second INSERT pour le même certificat renvoie 23505 (spec 2026-10-10).
          source_certificat_id: sourceCertificatId || null,
          status: 'scheduled',
          created_by: createdBy || null,
        })
        .select()
        .single();

      if (error) {
        logger.error('[sav] createSAV error:', error);
        return { data: null, error };
      }

      return { data, error: null };
    } catch (err) {
      logger.error('[sav] createSAV error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Ouvre une demande SAV pour un client depuis la fenêtre « Nouveau RDV » (type SAV) :
   * relit le projet et le contrat actif du client, puis `createSAV`. Même donnée que
   * la fenêtre « Nouvelle demande SAV ».
   * @returns {Promise<{ data: object|null, error: object|null }>}
   */
  async ouvrirDemandePourClient({ orgId, clientId, savDescription, savUrgency = null, createdBy = null }) {
    const { data: client, error: lectureErr } = await supabase
      .from('majordhome_clients_all')
      .select('project_id, has_active_contract')
      .eq('id', clientId)
      .maybeSingle();
    if (lectureErr || !client?.project_id) {
      return { data: null, error: lectureErr || { message: 'client_sans_projet' } };
    }
    let contractId = null;
    if (client.has_active_contract) {
      const { data: contrat } = await supabase
        .from('majordhome_contracts')
        .select('id')
        .eq('client_id', clientId)
        .eq('status', 'active')
        .maybeSingle();
      contractId = contrat?.id || null;
    }
    return this.createSAV({
      orgId, clientId, contractId, projectId: client.project_id,
      savDescription, savOrigin: 'appel_client', savUrgency, createdBy,
    });
  },

  // ==========================================================================
  // MUTATIONS
  // ==========================================================================

  /**
   * Mettre à jour le workflow_status (transition kanban)
   */
  async updateWorkflowStatus(interventionId, newStatus) {
    if (!interventionId || !newStatus) throw new Error('[sav] interventionId et newStatus requis');

    try {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update({ workflow_status: newStatus })
        .eq('id', interventionId)
        .select()
        .single();

      if (error) {
        logger.error('[sav] updateWorkflowStatus error:', error);
        return { data: null, error };
      }

      return { data, error: null };
    } catch (err) {
      logger.error('[sav] updateWorkflowStatus error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Planifie une carte entretien/SAV : crée le(s) RDV (1 par créneau), pose la date
   * + workflow_status='planifie', confirme un éventuel brouillon Web.
   * Source unique appelée par le kanban ET le modal ContractModal.
   *
   * Souplesse (spec 2026-09-12) : `timeFlexMinutes` s'applique à chaque créneau
   * (sauf s'il porte déjà le sien) ; `decalages` = les voisins adaptables que le
   * moteur a dû glisser pour faire rentrer le RDV — écrits APRÈS le RDV, jamais
   * en silence : un décalage refusé remonte en erreur (le RDV, lui, est posé).
   * @returns {{ error: any }}
   */
  async scheduleEntretien({ card, slots, includesEntretien = false, coreOrgId, timeFlexMinutes = null, decalages = [] }) {
    try {
      if (!card?.id || !slots?.length) return { error: { message: 'invalid_args' } };
      const isSav = card.intervention_type === 'sav';

      const { appointmentsService } = await import('@services/appointments.service');

      // Décalage du voisin adaptable (un seul en V1, mais on itère) — AVANT la
      // pose : un voisin glissé dans sa tolérance sans RDV posé est anodin ;
      // l'inverse (RDV posé, voisin pas glissé) est un chevauchement. Chaque
      // voisin est relu et le décalage refusé si son état a changé depuis la
      // proposition (déplacé, figé, souplesse modifiée, clos) — revue 2026-09-12.
      const { faits: decalagesFaits, error: decalageError } = await decalerVoisins(appointmentsService, decalages);
      if (decalageError) {
        await annulerDecalages(appointmentsService, decalagesFaits);
        return { error: decalageError };
      }

      const slotsAvecSouplesse = slots.map((s) => ({ ...s, timeFlexMinutes: s.timeFlexMinutes ?? timeFlexMinutes }));
      const { error: appointmentError } = await appointmentsService.createAppointmentBatch(slotsAvecSouplesse, {
        coreOrgId,
        appointment_type: isSav ? 'service' : 'maintenance',
        intervention_id: card.id,
        client_id: card.client_id || null,
        client_name: card.client_last_name || card.client_name || 'Sans nom',
        client_first_name: card.client_first_name || null,
        client_phone: card.client_phone || '',
        client_email: card.client_email || null,
        address: card.client_address || null,
        city: card.client_city || null,
        postal_code: card.client_postal_code || null,
        subjectPrefix: isSav ? (includesEntretien ? 'SAV + Entretien' : 'SAV') : 'Entretien',
      });
      if (appointmentError) {
        // Le RDV n'est pas posé : on remet le voisin à son heure (au mieux).
        await annulerDecalages(appointmentsService, decalagesFaits);
        return { error: appointmentError };
      }

      const fields = { scheduled_date: slots[0].date };
      if (isSav && includesEntretien !== (card.includes_entretien || false)) {
        fields.includes_entretien = includesEntretien;
      }
      await savService.updateFields(card.id, fields);
      await savService.updateWorkflowStatus(card.id, 'planifie');

      if (card.client_id && card.tags?.includes('Web')) {
        const { clientsService } = await import('@services/clients.service');
        await clientsService.confirmWebDraft(card.client_id);
      }
      return { error: null };
    } catch (error) {
      logger.error('[sav] scheduleEntretien error:', error);
      return { error };
    }
  },

  /**
   * Déplanifie une carte entretien/SAV (miroir de scheduleEntretien) : supprime
   * chaque RDV actif qui lui est lié via `appointmentsService.deleteAppointment`
   * (techniciens, Google Calendar, reflux de carte) puis remet
   * `workflow_status='a_planifier'`. Source unique appelée par le kanban
   * (drag Planifié → À planifier) ET la modale.
   *
   * Le reste de la trace est effacé en base par le trigger
   * `trg_intervention_unschedule` (migration 20260918_1) sur la transition
   * Planifié → À planifier : `scheduled_date` → NULL et suppression des enfants
   * « certificat par équipement » vierges — côté DB parce que la policy DELETE
   * d'interventions exige `clients.delete` (org_admin seul : un DELETE depuis le
   * front serait un no-op silencieux pour un team_leader).
   *
   * Sans ça, la carte revenait en « À planifier » avec ses créneaux toujours
   * inscrits au planning (tournée déplanifiée le 2026-09-18 : 3 RDV fantômes,
   * et toute retouche de l'un d'eux aurait renvoyé la carte en « Planifié »).
   *
   * Un échec de suppression arrête net : les RDV déjà supprimés ont chacun
   * recalculé la carte (elle reste « Planifié » tant qu'il en reste un), on ne
   * laisse jamais un état à moitié déplanifié.
   * @returns {{ deleted: number, error: any }}
   */
  async unscheduleEntretien({ card, coreOrgId }) {
    try {
      if (!card?.id || !coreOrgId) return { deleted: 0, error: { message: 'invalid_args' } };

      const { appointmentsService } = await import('@services/appointments.service');
      const orgId = await getMajordhomeOrgId(coreOrgId);

      // Même périmètre que recomputeEntretienWorkflow (appointments.service) : tout
      // RDV non annulé / non no_show maintient la carte en « Planifié ». En laisser
      // un (même `completed`) ferait remonter la carte à la prochaine retouche.
      const { data: rdvs, error: readError } = await supabase
        .from('majordhome_appointments')
        .select('id')
        .eq('org_id', orgId)
        .eq('intervention_id', card.id)
        .not('status', 'in', '(cancelled,no_show)');
      if (readError) return { deleted: 0, error: readError };

      let deleted = 0;
      for (const rdv of rdvs || []) {
        const { error } = await appointmentsService.deleteAppointment(rdv.id);
        if (error) return { deleted, error };
        deleted += 1;
      }

      // Explicite même si le dernier deleteAppointment a déjà fait refluer la carte :
      // couvre la carte « Planifié » sans RDV (legacy) — le trigger fait le reste.
      // Carte entretien sans contrat : retirée (déjà par le dernier deleteAppointment, ou
      // ici pour la legacy sans RDV) — sinon updateWorkflowStatus échouerait sur une
      // ligne absente, ou ferait réapparaître un attendu sans contrat.
      if (!card.contract_id && await releaseOrphanEntretienCard(card.id)) {
        return { deleted, error: null };
      }
      const { error: statusError } = await savService.updateWorkflowStatus(card.id, 'a_planifier');
      return { deleted, error: statusError || null };
    } catch (error) {
      logger.error('[sav] unscheduleEntretien error:', error);
      return { deleted: 0, error };
    }
  },

  /**
   * Mettre à jour le statut commande pièces
   */
  async updatePartsOrderStatus(interventionId, status) {
    if (!interventionId) throw new Error('[sav] interventionId requis');

    try {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update({ parts_order_status: status || null })
        .eq('id', interventionId)
        .select()
        .single();

      if (error) {
        logger.error('[sav] updatePartsOrderStatus error:', error);
      }

      return { data, error: error || null };
    } catch (err) {
      logger.error('[sav] updatePartsOrderStatus error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Mettre à jour le devis (montant + statut)
   */
  async updateDevis(interventionId, { amount, status }) {
    if (!interventionId) throw new Error('[sav] interventionId requis');

    try {
      const updates = {};
      if (amount !== undefined) updates.devis_amount = amount;
      if (status !== undefined) updates.devis_status = status;

      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update(updates)
        .eq('id', interventionId)
        .select()
        .single();

      if (error) {
        logger.error('[sav] updateDevis error:', error);
      }

      return { data, error: error || null };
    } catch (err) {
      logger.error('[sav] updateDevis error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Mettre à jour les notes
   */
  async updateNotes(interventionId, notes) {
    if (!interventionId) throw new Error('[sav] interventionId requis');

    try {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update({ report_notes: notes || null })
        .eq('id', interventionId)
        .select()
        .single();

      if (error) {
        logger.error('[sav] updateNotes error:', error);
      }

      return { data, error: error || null };
    } catch (err) {
      logger.error('[sav] updateNotes error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Mettre à jour la description SAV
   */
  async updateSavDescription(interventionId, description) {
    if (!interventionId) throw new Error('[sav] interventionId requis');

    try {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update({ sav_description: description || null })
        .eq('id', interventionId)
        .select()
        .single();

      if (error) {
        logger.error('[sav] updateSavDescription error:', error);
      }

      return { data, error: error || null };
    } catch (err) {
      logger.error('[sav] updateSavDescription error:', err);
      return { data: null, error: err };
    }
  },

  /**
   * Sauvegarde groupée de tous les champs éditables d'un item SAV/Entretien.
   * Utilisé par le bouton "Enregistrer" de la modale.
   * Ne met à jour que les champs fournis (partial update).
   */
  async updateFields(interventionId, fields) {
    if (!interventionId) throw new Error('[sav] interventionId requis');

    try {
      const updates = {};
      if (fields.sav_description !== undefined) updates.sav_description = fields.sav_description || null;
      if (fields.report_notes !== undefined) updates.report_notes = fields.report_notes || null;
      if (fields.devis_amount !== undefined) updates.devis_amount = fields.devis_amount;
      if (fields.devis_status !== undefined) updates.devis_status = fields.devis_status || null;
      if (fields.parts_order_status !== undefined) updates.parts_order_status = fields.parts_order_status || null;
      if (fields.includes_entretien !== undefined) updates.includes_entretien = !!fields.includes_entretien;
      if (fields.sav_urgency !== undefined) updates.sav_urgency = fields.sav_urgency || null;
      if (fields.invoiced_at !== undefined) updates.invoiced_at = fields.invoiced_at;
      // Id de la facture Pennylane créée depuis la carte (push MDH → PL, spec 2026-09-21)
      if (fields.invoice_id !== undefined) updates.invoice_id = fields.invoice_id || null;
      if (fields.scheduled_date !== undefined) updates.scheduled_date = fields.scheduled_date || null;
      // Commande « personnes × jours » du SAV (spec 2026-09-21) : null = non renseigné.
      if (fields.planned_team_size !== undefined) updates.planned_team_size = fields.planned_team_size ?? null;
      if (fields.planned_days !== undefined) updates.planned_days = fields.planned_days ?? null;
      // Rattrapage du rattachement contrat (carte créée avant la saisie du contrat).
      // Volontairement NON destructif : on ne pose que du renseigné, jamais de NULL —
      // un détachement doit rester un geste explicite, pas un effet de bord.
      if (fields.contract_id) updates.contract_id = fields.contract_id;

      if (Object.keys(updates).length === 0) {
        return { data: null, error: null };
      }

      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update(updates)
        .eq('id', interventionId)
        .select()
        .single();

      if (error) {
        logger.error('[sav] updateFields error:', error);
      }

      return { data, error: error || null };
    } catch (err) {
      logger.error('[sav] updateFields error:', err);
      return { data: null, error: err };
    }
  },

  // ==========================================================================
  // CERTIFICATS MULTI-ÉQUIPEMENTS (interventions enfants)
  // ==========================================================================

  /**
   * Récupérer les interventions enfants d'un parent (1 par équipement).
   * Pas de données équipement : l'appelant étiquette depuis `getClientEquipments`.
   * @param {string} parentId - ID de l'intervention parent
   * @returns {Promise<{ data: Array|null, error: Error|null }>}
   */
  async getChildInterventions(parentId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .select('id, parent_id, equipment_id, workflow_status, status, created_at')
        .eq('parent_id', parentId)
        .order('created_at');

      if (error) throw error;
      return data || [];
    }, 'sav.getChildInterventions');
  },

  /**
   * Créer les interventions enfants (1 par équipement du contrat)
   * @param {string} parentId - ID de l'intervention parent
   * @param {Array} equipments - Liste d'équipements [{ id, ... }]
   * @param {Object} ctx - Contexte { projectId, clientId, contractId }
   * @returns {Promise<{ data: Array|null, error: Error|null }>}
   */
  async createChildInterventions(parentId, equipments, { projectId, clientId, contractId }) {
    return withErrorHandling(async () => {
      // interventions.project_id est NOT NULL sans défaut : un appelant qui a chargé le
      // parent sans sa colonne project_id ferait échouer l'insert en 23502, message
      // illisible côté UI. On le dit en clair (vécu : EventModal, 2026-09-11 → 09-21).
      if (!projectId) throw new Error('[sav] projectId requis pour créer les certificats (parent chargé sans project_id ?)');

      const rows = equipments.map((eq) => ({
        parent_id: parentId,
        equipment_id: eq.id,
        project_id: projectId,
        client_id: clientId,
        contract_id: contractId,
        intervention_type: 'entretien',
        workflow_status: 'planifie',
        status: 'scheduled',
      }));

      const { data, error } = await supabase
        .from('majordhome_interventions')
        .insert(rows)
        .select('id, equipment_id, workflow_status, status');

      if (error) throw error;
      return data;
    }, 'sav.createChildInterventions');
  },

  /**
   * Marquer une intervention comme réalisée (workflow_status + status)
   * Utilisé par le CertificatWizard après génération du PDF.
   *
   * Invariant : « Réalisé » ⇒ visite datée sur le contrat.
   * - enfant (certificat par équipement) → la clôture du parent enregistre la visite ;
   * - racine entretien marquée directement (wizard ouvert sur le parent) → personne
   *   d'autre n'appelle `completeParentEntretien`, la visite est posée ici.
   * @param {string} interventionId - ID de l'intervention
   * @param {{ visitDate?: string }} [opts] - date de la visite (ex. `date_intervention` du certificat)
   * @returns {Promise<{ data: Object|null, error: Error|null }>}
   */
  async markRealise(interventionId, { visitDate } = {}) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update({ workflow_status: 'realise', status: 'completed' })
        .eq('id', interventionId)
        .select('id, parent_id, intervention_type, client_id, contract_id, scheduled_date, technician_id, technician_name, created_by')
        .single();

      if (error) throw error;

      if (data?.parent_id) {
        // La date du certificat (visitDate) suit jusqu'à la visite du parent : la date du RDV
        // peut être postérieure à l'intervention réelle, et la base refuse une visite future.
        const { error: parentError } = await maybeCompleteParent(data.parent_id, { visitDate });
        if (parentError) throw new Error(`visite non enregistrée : ${parentError.message || parentError}`);
      } else if (data?.intervention_type === 'entretien') {
        const orgId = await getCoreOrgIdForRoot(data.id);
        const contractId = await resolveRootContractId(data, orgId);
        if (!contractId) throw new Error('visite non enregistrée : la carte n’est liée à aucun contrat actif');
        const { error: visitError } = await recordRootVisit({ ...data, contract_id: contractId }, orgId, {
          visitDate: visitDateBornee(visitDate || data.scheduled_date),
        });
        // La carte est déjà « Réalisé » : on remonte l'échec au lieu de l'avaler,
        // c'est exactement l'état « réalisé sans date » qu'on veut voir.
        if (visitError) throw new Error(`visite non enregistrée : ${visitError.message || visitError}`);
      }

      return data;
    }, 'sav.markRealise');
  },

  /**
   * Marquer un enfant comme NÉANT (pas d'intervention sur cet équipement)
   * @param {string} childId - ID de l'intervention enfant
   * @returns {Promise<{ data: Object|null, error: Error|null }>}
   */
  async markChildNeant(childId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update({ workflow_status: 'realise', status: 'cancelled' })
        .eq('id', childId)
        .select('id, parent_id')
        .single();

      if (error) throw error;

      if (data?.parent_id) {
        const { error: parentError } = await maybeCompleteParent(data.parent_id);
        if (parentError) throw new Error(`visite non enregistrée : ${parentError.message || parentError}`);
      }

      return data;
    }, 'sav.markChildNeant');
  },

  /**
   * Annuler le NÉANT sur un enfant (revient à « à faire »)
   * @param {string} childId - ID de l'intervention enfant
   * @returns {Promise<{ data: Object|null, error: Error|null }>}
   */
  async unmarkChildNeant(childId) {
    return withErrorHandling(async () => {
      const { data, error } = await supabase
        .from('majordhome_interventions')
        .update({ workflow_status: 'planifie', status: 'scheduled' })
        .eq('id', childId)
        .select()
        .single();

      if (error) throw error;
      return data;
    }, 'sav.unmarkChildNeant');
  },

  /**
   * Vérifie si tous les enfants sont traités et clôture le parent.
   * - Transition parent → realise
   * - Insert maintenance_visit (chaînage annuel)
   * - Sauvegarde report_notes du parent
   *
   * @param {string} parentId - ID de l'intervention parent
   * @param {string} orgId - ID de l'organisation (core)
   * @param {string} [reportNotes] - Notes internes
   * @returns {Promise<{ data: { allDone: boolean }|null, error: Error|null }>}
   */
  async completeParentEntretien(parentId, orgId, reportNotes, { visitDate: certificatDate } = {}) {
    return withErrorHandling(async () => {
      // 1) Vérifier tous les enfants
      const { data: children, error: childErr } = await supabase
        .from('majordhome_interventions')
        .select('id, workflow_status')
        .eq('parent_id', parentId);

      if (childErr) throw childErr;

      const allDone = children && children.length > 0 &&
        children.every((c) => c.workflow_status === 'realise');

      if (!allDone) return { allDone: false };

      // 2) Lire le parent pour récupérer scheduled_date + infos technicien
      const { data: parent } = await supabase
        .from('majordhome_interventions')
        .select('id, client_id, contract_id, scheduled_date, technician_id, technician_name, created_by')
        .eq('id', parentId)
        .single();

      // Date réelle de l'intervention (certificat) avant la date du RDV ; jamais dans le futur
      // (garde-fou DB 20260928_1 — vécu GUILLOU 2026-10-07 : RDV le 09/10, certificat le 07/10,
      // visite refusée et jamais reposée).
      const visitDate = visitDateBornee(certificatDate || parent?.scheduled_date);

      // 3) Transition parent → realise
      const { error: parentErr } = await supabase
        .from('majordhome_interventions')
        .update({
          workflow_status: 'realise',
          status: 'completed',
          report_notes: reportNotes || null,
          scheduled_date: visitDate,
          updated_at: new Date().toISOString(),
        })
        .eq('id', parentId);

      if (parentErr) throw parentErr;

      // 4) Insert maintenance_visit (chaînage annuel) — jamais sauté en silence :
      //    carte sans contrat → rattachée au contrat actif du client, sinon erreur.
      const contractId = await resolveRootContractId({ ...parent, id: parentId }, orgId);
      if (!contractId) throw new Error('la carte n’est liée à aucun contrat actif');
      const { error: visitError } = await recordRootVisit({ ...parent, contract_id: contractId }, orgId, { visitDate, notes: reportNotes });
      if (visitError) throw visitError;

      return { allDone: true };
    }, 'sav.completeParentEntretien');
  },

  /**
   * Envoie une demande d'avis client (WhatsApp + fallback SMS) via N8N
   */
  async sendAvisRequest({ interventionId = null, clientId, clientFirstName, clientName, clientPhone, clientPhoneSecondary, orgId, campaign = 'avis_j1' }) {
    // Normaliser pour dédupliquer (ex: "06 12..." et "0612...")
    const normalize = (phone) => String(phone || '').replace(/[\s.-]/g, '');

    // Collecter tous les mobiles uniques (primaire + secondaire pour Mr + Mme)
    const mobiles = [];
    const seen = new Set();
    [clientPhone, clientPhoneSecondary].forEach((p) => {
      if (isMobileFR(p)) {
        const key = normalize(p);
        if (!seen.has(key)) {
          seen.add(key);
          mobiles.push(p);
        }
      }
    });

    if (mobiles.length === 0) {
      if (!clientPhone && !clientPhoneSecondary) {
        return { data: null, error: new Error('Le client n\'a pas de numéro de téléphone') };
      }
      return { data: null, error: new Error('Aucun numéro mobile (06/07) disponible pour ce client') };
    }

    // Envoi séquentiel : un destinataire = un appel = une ligne dans sms_logs.
    let successCount = 0;
    let firstError = null;

    for (const phone of mobiles) {
      const { error } = await invokeSmsSend({
        campaign,
        phone,
        org_id: orgId,
        client_id: clientId,
        intervention_id: interventionId,
        vars: { first_name: clientFirstName || '', name: clientName || '' },
      });

      if (error) {
        logger.error(`[sav] sendAvisRequest error for ${phone}:`, error);
        if (!firstError) firstError = error;
      } else {
        successCount++;
      }
    }

    if (successCount === 0) {
      return { data: null, error: firstError || new Error('Échec de l\'envoi') };
    }

    return {
      data: { success: true, sentCount: successCount, failCount: mobiles.length - successCount, total: mobiles.length },
      error: null,
    };
  },

  /**
   * Envoie un SMS de rappel d'entretien à un client sous contrat.
   * Campagne 'rappel_entretien' (distincte de l'avis 'avis_j1'). Mono-destinataire.
   * Déclenché depuis l'onglet Programmation (SectorGroupView).
   * N8N envoie le SMS ET log dans sms_logs (campaign_name='rappel_entretien').
   */
  async sendRappelRdv({ appointment, technicianName, orgId }) {
    const phone = [appointment?.client_phone].find((p) => isMobileFR(p));
    if (!phone) {
      return { data: null, error: new Error(appointment?.client_phone ? 'Aucun numéro mobile (06/07) pour ce client' : 'Le client n\'a pas de numéro de téléphone') };
    }
    const { error } = await invokeSmsSend({
      campaign: 'rappel_rdv',
      phone,
      org_id: orgId,
      client_id: appointment.client_id || undefined,
      intervention_id: appointment.intervention_id || undefined,
      vars: buildRappelRdvVars({
        clientFirstName: appointment.client_first_name,
        clientLastName: appointment.client_name,
        date: appointment.scheduled_date,
        startTime: appointment.scheduled_start,
        technicianName,
      }),
    });
    if (error) {
      logger.error('[sav] sendRappelRdv error:', error);
      return { data: null, error };
    }
    // Même marque que le cron sms-rappel-rdv : il ne renverra pas ce rappel.
    const sentAt = new Date().toISOString();
    const { error: markErr } = await supabase
      .from('majordhome_appointments')
      .update({ client_notified_at: sentAt })
      .eq('id', appointment.id)
      .eq('org_id', appointment.org_id);
    if (markErr) logger.error('[sav] sendRappelRdv : marque client_notified_at non posée', markErr);
    return { data: { sentAt, marque: !markErr }, error: null };
  },

  async sendEntretienReminder({ contractId: _contractId, clientId, clientFirstName, clientName, clientPhone, orgId }) {
    if (!isMobileFR(clientPhone)) {
      const reason = clientPhone
        ? 'Aucun numéro mobile (06/07) disponible pour ce client'
        : 'Le client n\'a pas de numéro de téléphone';
      return { data: null, error: new Error(reason) };
    }

    // ⚠ `contractId` n'est pas transmis : sms_logs ne porte pas de contract_id.
    // L'état « déjà relancé cette année » reste donc indexé par CLIENT — limite
    // connue et assumée (un client multi-contrats est marqué relancé après un
    // seul SMS). Le paramètre est conservé dans la signature pour ne pas
    // toucher les appelants, et parce que c'est lui qu'il faudra passer le jour
    // où la colonne existera.
    // `full_name` en MAJUSCULES : les noms sont stockés ainsi en base, et c'est
    // ce que produisait le workflow N8N — on ne change pas le texte reçu par le
    // client au passage. Vide si les deux champs manquent : le gabarit recolle
    // la ponctuation orpheline côté edge.
    const fullName = [clientFirstName, clientName]
      .filter(Boolean).join(' ').trim().toUpperCase();

    const { error } = await invokeSmsSend({
      campaign: 'rappel_entretien',
      phone: clientPhone,
      org_id: orgId,
      client_id: clientId,
      vars: {
        first_name: clientFirstName || '',
        name: clientName || '',
        full_name: fullName,
      },
    });

    if (error) {
      logger.error('[sav] sendEntretienReminder error:', error);
      return { data: null, error };
    }
    return { data: { success: true }, error: null };
  },

  /**
   * SMS d'heure de passage (consolidation « Figer la journée », spec 2026-09-12) :
   * « votre technicien passera vers 10h30 ». Campagne `heure_de_passage`, gabarit
   * dans core.organizations.settings.sms.templates — absent ⇒ l'edge répond
   * `campaign_template_missing`, remonté tel quel (l'appelant le dit à l'écran).
   * Pas de mobile FR ⇒ `no_mobile` (pas une erreur d'envoi, juste rien à envoyer).
   */
  /**
   * SMS d'heure de passage (campagne `heure_de_passage`, vars first_name / name /
   * date / heure / technicien). `date` et `heure` sont envoyées telles quelles :
   * l'appelant passe une date déjà lisible (« 14 octobre 2026 »), jamais l'ISO.
   * Erreur `no_mobile` si le numéro n'est pas un mobile FR (à prévenir par téléphone).
   */
  async sendHeureDePassage({ orgId, clientId, clientPhone, clientFirstName, clientName, date, heure, technicien }) {
    if (!isMobileFR(clientPhone)) return { data: null, error: new Error('no_mobile') };
    const { error } = await invokeSmsSend({
      campaign: 'heure_de_passage',
      phone: clientPhone,
      org_id: orgId,
      client_id: clientId || undefined,
      vars: {
        first_name: clientFirstName || '',
        name: clientName || '',
        date: date || '',
        heure: heure || '',
        technicien: technicien || '',
      },
    });
    if (error) return { data: null, error };
    return { data: { success: true }, error: null };
  },
};

export default savService;
