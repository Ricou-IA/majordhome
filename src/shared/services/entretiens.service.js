/**
 * entretiens.service.js - Majord'home Artisan
 * ============================================================================
 * Service de gestion de la page Entretiens :
 * liste contrats enrichis (client info), stats dashboard, vue secteurs, visites.
 *
 * Utilise les vues publiques :
 * - majordhome_contracts (enrichie avec client_name, client_address, etc.)
 * - majordhome_maintenance_visits (visites de maintenance)
 *
 * Écritures :
 * - .schema('majordhome').from('contracts') pour les contrats (updateContract)
 * - majordhome_maintenance_visits (vue publique auto-updatable) pour les visites
 *
 * @version 2.0.0 - Reconnexion au nouveau modèle contracts (remplace pending_contracts)
 * @version 1.0.0 - Sprint 5 (ancien système pending_contracts — supprimé)
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { logger } from '@/lib/logger';
import { escapePostgrestSearchTerm, fetchAllPages } from '@/lib/postgrestUtils';
import { CONTRACT_STATUSES, CONTRACT_FREQUENCIES } from '@services/contracts.service';
import { clusterSectorsByProximity } from '@/lib/sectorClustering';
import { normaliserSecteur } from '@/lib/tournee/secteurs';
import { fetchCityPopulations } from '@/lib/communePopulation';
import { statutVisiteAnnee, compterVisitesAnnee } from '@/lib/entretienVisitStatus';
import { aujourdhuiIso } from '@/lib/datesFr';

// ============================================================================
// RÉEXPORT DES CONSTANTES (pour backward-compat des imports)
// ============================================================================

export { CONTRACT_STATUSES, CONTRACT_FREQUENCIES };

// ============================================================================
// HELPER INTERNE — Carte Kanban depuis recordVisit (visite réalisée, année en cours)
// ============================================================================

/**
 * Une visite RÉALISÉE de l'année en cours doit avoir sa carte Kanban entretien en
 * « Réalisé ». Quand la carte existe, le trigger DB `sync_intervention_from_visit`
 * s'en charge (realise / completed / scheduled_date / report_date) ; ce helper ne
 * couvre que le cas « pas de carte » (visite saisie après coup depuis la fiche
 * contrat) en créant la racine directement dans le même état.
 *
 * Il ne touche JAMAIS au planning : un RDV a toujours une personne (Eric,
 * 2026-09-17), or ce formulaire n'en choisit pas. Planifier reste le métier de
 * l'assistant (CTA « Planifier »). Jusqu'au 2026-09-17 ce helper insérait un RDV
 * `scheduled` à 09:00, antidaté, sans technicien — 8 RDV fantômes chez Mayer.
 */
async function ensureRealisedCardForVisit({ contractId, visitDate, notes, userId }) {
  const { data: contract } = await supabase
    .from('majordhome_contracts')
    .select('client_id')
    .eq('id', contractId)
    .single();

  if (!contract?.client_id) return;

  // project_id obligatoire pour une intervention
  const { data: client } = await supabase
    .from('majordhome_clients')
    .select('project_id')
    .eq('id', contract.client_id)
    .single();

  if (!client?.project_id) return;

  // Carte existante du contrat — OU carte du client restée sans contrat (posée avant la
  // création/réactivation du contrat) : sans ce second cas, on créait un doublon
  // (LECARPENTIER CTR-00783, 2026-09-02). Ids issus de la base, pas d'input utilisateur.
  const { data: existingParent } = await supabase
    .from('majordhome_interventions')
    .select('id, contract_id')
    .or(`contract_id.eq.${contractId},and(client_id.eq.${contract.client_id},contract_id.is.null)`)
    .eq('intervention_type', 'entretien')
    .is('parent_id', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingParent?.id && existingParent.contract_id) {
    // Le trigger l'a déjà passée en Réalisé à l'UPSERT de la visite.
    return;
  }
  if (existingParent?.id) {
    // Carte sans contrat : invisible du trigger (il cherche par contrat) → on la rattache
    // et on la clôture nous-mêmes.
    const { error: attachErr } = await supabase
      .from('majordhome_interventions')
      .update({ contract_id: contractId, status: 'completed', scheduled_date: visitDate, report_date: visitDate })
      .eq('id', existingParent.id);
    if (attachErr) {
      logger.error('[entretiensService] rattachement carte sans contrat error:', attachErr);
      return;
    }
    // « facture » est un état plus avancé que « realise » : on ne le rétrograde pas.
    const { error: wfErr } = await supabase
      .from('majordhome_interventions')
      .update({ workflow_status: 'realise' })
      .eq('id', existingParent.id)
      .neq('workflow_status', 'facture');
    if (wfErr) logger.error('[entretiensService] clôture carte rattachée error:', wfErr);
    return;
  }

  const { error: insertErr } = await supabase
    .from('majordhome_interventions')
    .insert({
      project_id: client.project_id,
      client_id: contract.client_id,
      contract_id: contractId,
      intervention_type: 'entretien',
      workflow_status: 'realise',
      status: 'completed',
      scheduled_date: visitDate,
      report_date: visitDate,
      report_notes: notes || null,
      created_by: userId || null,
      tags: ['Contrat'],
    });

  if (insertErr) {
    logger.error('[entretiensService] CREATE entretien réalisé error:', insertErr);
  }
}

// ============================================================================
// HELPER EXPORTÉ — Matérialisation carte entretien (sans appointment)
// ============================================================================

/**
 * Matérialise (ou réutilise) la carte Kanban entretien/SAV d'un client, SANS créer
 * d'appointment (le RDV est créé à part par le flux d'activation de prise de RDV).
 *
 * Idempotent : réutilise la carte parent non terminale existante du client + type.
 * Bloc A — consommé par `resolveCardForAppointment` (appointmentActivation.service).
 *
 * @param {Object} p
 * @param {string} p.clientId
 * @param {string|null} [p.contractId] - lié au contrat actif si présent (sinon carte dégradée)
 * @param {string|null} [p.visitDate] - pré-remplit interventions.scheduled_date (compat legacy ; la date d'affichage est dérivée du RDV)
 * @param {string|null} [p.userId]
 * @param {'entretien'|'sav'} [p.interventionType]
 * @returns {Promise<{ interventionId: string|null, created?: boolean, error: any }>}
 *   `created` = la carte vient d'être insérée (l'appelant peut la ramener en
 *   « À planifier » si la pose du RDV échoue juste après — elle naît « Planifié »).
 */
export async function ensureEntretienCard({
  clientId,
  contractId = null,
  visitDate = null,
  userId = null,
  interventionType = 'entretien',
}) {
  if (!clientId) return { interventionId: null, error: 'client_requis' };

  // project_id obligatoire pour une intervention (INNER JOIN core.projects dans la vue)
  const { data: client } = await supabase
    .from('majordhome_clients')
    .select('project_id')
    .eq('id', clientId)
    .maybeSingle();
  if (!client?.project_id) return { interventionId: null, error: 'client_sans_projet' };

  // Anti-doublon : carte parent non terminale déjà existante pour ce client + type
  const { data: existing } = await supabase
    .from('majordhome_interventions')
    .select('id')
    .eq('client_id', clientId)
    .eq('intervention_type', interventionType)
    .is('parent_id', null)
    .not('workflow_status', 'in', '(realise,facture)')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return { interventionId: existing.id, created: false, error: null };

  const { data: created, error } = await supabase
    .from('majordhome_interventions')
    .insert({
      project_id: client.project_id,
      client_id: clientId,
      contract_id: contractId,
      intervention_type: interventionType,
      workflow_status: 'planifie',
      scheduled_date: visitDate,
      status: 'scheduled',
      created_by: userId,
      tags: contractId ? ['Contrat'] : [],
    })
    .select('id')
    .single();

  if (error) {
    logger.error('[entretiensService] ensureEntretienCard insert error:', error);
    return { interventionId: null, error };
  }
  return { interventionId: created.id, created: true, error: null };
}

// ============================================================================
// HELPER EXPORTÉ — Retrait d'une carte entretien sans contrat devenue vide
// ============================================================================

/**
 * Une carte entretien SANS contrat qui perd son dernier RDV n'a aucune raison de
 * retomber en « À planifier » (pas d'entretien sans contrat) : la RPC
 * `entretien_card_release_orphan` la supprime si elle est vide (aucun RDV actif,
 * certificat, facture, SMS, demande de service ; enfants vierges). Toute autre carte
 * est laissée intacte et l'appelant applique le reflux habituel.
 *
 * @param {string} interventionId
 * @returns {Promise<boolean>} true si la carte n'existe plus (retirée ou introuvable)
 */
export async function releaseOrphanEntretienCard(interventionId) {
  if (!interventionId) return false;
  const { data, error } = await supabase.rpc('entretien_card_release_orphan', {
    p_intervention_id: interventionId,
  });
  if (error) {
    logger.error('[entretiensService] releaseOrphanEntretienCard error:', error);
    return false;
  }
  return data?.released === true || data?.reason === 'not_found';
}

// ============================================================================
// HELPER EXPORTÉ — Contrats déjà rattachés à une carte d'entretien active
// ============================================================================

/**
 * Contrats ayant déjà une carte d'entretien NON TERMINALE (`workflow_status
 * != 'realise'`) — garde-fou anti-doublon partagé par tout écran qui propose
 * de planifier un contrat : un contrat déjà présent ici ne doit PAS être
 * reproposé comme "à planifier" ailleurs, sinon un second clic pose un
 * second RDV sur la même carte.
 *
 * Historiquement inline dans `Entretiens.jsx` (onglet Programmation) ;
 * factorisé ici pour que `tournees.service.js::getContratsDus` (Tournées,
 * revue finale C3) applique EXACTEMENT la même règle plutôt que d'en
 * réinventer une seconde qui aurait fini par diverger.
 *
 * `effective_contract_id` (pas `contract_id`) : une carte créée avant la
 * saisie du contrat a `contract_id` NULL et serait absente du Set sans lui
 * (migration 20260728_1).
 *
 * @param {{ orgId: string }} params  org CORE — `majordhome_entretien_sav.org_id`
 *   dérive du client/contrat, tous deux côté CORE (cf. gotcha "Intervention
 *   org = client OU contrat", CLAUDE.md).
 * @returns {Promise<{ data: Set<string>, error: Error|null }>}
 */
export async function getPlannedContractIds({ orgId }) {
  try {
    const { data, error } = await supabase
      .from('majordhome_entretien_sav')
      .select('effective_contract_id')
      .eq('org_id', orgId)
      .eq('intervention_type', 'entretien')
      .neq('workflow_status', 'realise');
    if (error) return { data: new Set(), error };
    return { data: new Set((data || []).map((r) => r.effective_contract_id).filter(Boolean)), error: null };
  } catch (error) {
    logger.error('[entretiensService] getPlannedContractIds', error);
    return { data: new Set(), error };
  }
}

// ============================================================================
// SERVICE
// ============================================================================

// Cache module-level des maps grand secteur (photo RDV). La partition est stable ;
// 30 min suffisent largement (et c'est de toute façon une « photo » figée à la création).
let _gsMapCache = { orgId: null, ts: 0, byClient: null, byCp: null };
const GS_MAP_TTL_MS = 30 * 60 * 1000;

export const entretiensService = {
  // ==========================================================================
  // CONTRATS — LECTURE (vue enrichie majordhome_contracts)
  // ==========================================================================

  /**
   * Liste paginée des contrats avec filtres + infos client
   * @param {Object} params
   * @param {string} params.orgId - ID organisation
   * @param {Object} params.filters - Filtres (search, status, frequency)
   * @param {number} params.limit - Nombre max de résultats
   * @param {number} params.offset - Offset pour pagination
   * @returns {{ data, count, error }}
   */
  async getContracts({ orgId, filters = {}, limit = 50, offset = 0 }) {
    try {

      // Tri de la vue liste (brief UX P1-13) : colonnes permises seulement, nom du client en départage.
      const TRIS_PERMIS = ['client_name', 'maintenance_month', 'client_city', 'status'];
      const tri = TRIS_PERMIS.includes(filters.orderBy) ? filters.orderBy : 'client_name';
      let query = supabase
        .from('majordhome_contracts')
        .select('*', { count: 'exact' })
        .eq('org_id', orgId)
        .order(tri, { ascending: filters.ascending !== false, nullsFirst: false });
      if (tri !== 'client_name') query = query.order('client_name', { ascending: true, nullsFirst: false });

      // Filtre statut visite (PRIORITAIRE — implique status='active')
      // 'remaining' = actifs SANS visite (completed/scheduled) pour l'année en cours
      // 'done' = actifs AVEC visite completed pour l'année en cours
      if (filters.visitStatus === 'remaining') {
        query = query.eq('status', 'active');
        query = query.is('current_year_visit_status', null);
      } else if (filters.visitStatus === 'done') {
        query = query.eq('status', 'active');
        query = query.eq('current_year_visit_status', 'completed');
      } else if (filters.status) {
        // Filtre statut contrat (seulement quand visitStatus n'est pas actif)
        query = query.eq('status', filters.status);
      }

      // Exclure les archivés par défaut (quand aucun filtre statut explicite)
      // Les archivés ne s'affichent QUE si filters.status === 'archived'
      if (!filters.visitStatus && !filters.status) {
        query = query.neq('status', 'archived');
      }

      // Filtre recherche textuelle (nom client, commune, code postal, numéro de contrat)
      // P0.26 : escape pour eviter injection PostgREST via virgule/parentheses.
      if (filters.search && filters.search.trim()) {
        const safe = escapePostgrestSearchTerm(filters.search);
        if (safe) {
          const term = `%${safe}%`;
          query = query.or(`client_name.ilike.${term},client_city.ilike.${term},client_postal_code.ilike.${term},contract_number.ilike.${term}`);
        }
      }

      // Pagination
      query = query.range(offset, offset + limit - 1);

      const { data, count, error } = await query;

      if (error) {
        logger.error('[entretiensService] getContracts error:', error);
        return { data: [], count: 0, error };
      }

      return { data: data || [], count: count || 0, error: null };
    } catch (error) {
      logger.error('[entretiensService] getContracts exception:', error);
      return { data: [], count: 0, error };
    }
  },

  /**
   * Détail d'un contrat par ID (enrichi avec infos client)
   */
  async getContractById(contractId) {
    try {

      const { data, error } = await supabase
        .from('majordhome_contracts')
        .select('*')
        .eq('id', contractId)
        .single();

      if (error) {
        logger.error('[entretiensService] getContractById error:', error);
        return { data: null, error };
      }

      return { data, error: null };
    } catch (error) {
      logger.error('[entretiensService] getContractById exception:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // CONTRATS — ÉCRITURE
  // ==========================================================================

  /**
   * Mise à jour d'un contrat
   */
  async updateContract(contractId, updates) {
    try {

      const updateData = {};
      if (updates.status !== undefined) updateData.status = updates.status;
      if (updates.frequency !== undefined) updateData.frequency = updates.frequency;
      if (updates.startDate !== undefined) updateData.start_date = updates.startDate || null;
      if (updates.endDate !== undefined) updateData.end_date = updates.endDate || null;
      if (updates.nextMaintenanceDate !== undefined) updateData.next_maintenance_date = updates.nextMaintenanceDate || null;
      if (updates.maintenanceMonth !== undefined) updateData.maintenance_month = updates.maintenanceMonth ? parseInt(updates.maintenanceMonth) : null;
      if (updates.amount !== undefined) updateData.amount = updates.amount ? parseFloat(updates.amount) : null;
      if (updates.estimatedTime !== undefined) updateData.estimated_time = updates.estimatedTime ? parseFloat(updates.estimatedTime) : null;
      if (updates.notes !== undefined) updateData.notes = updates.notes || null;
      updateData.updated_at = new Date().toISOString();

      const { data, error } = await supabase
        .from('majordhome_contracts_write')
        .update(updateData)
        .eq('id', contractId)
        .select()
        .single();

      if (error) {
        logger.error('[entretiensService] updateContract error:', error);
        return { data: null, error };
      }

      return { data, error: null };
    } catch (error) {
      logger.error('[entretiensService] updateContract exception:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // STATISTIQUES
  // ==========================================================================

  /**
   * Stats agrégées pour le dashboard entretiens
   */
  async getStats(orgId, _year) {
    try {

      // Tous les contrats de l'org SAUF archivés (vue enrichie avec current_year_visit_status)
      // Lecture en entier : sans pagination, le serveur coupe à 1 000 lignes sans le dire
      // (841 contrats chez Mayer le 2026-11-22) et tous les compteurs seraient faux.
      const allContracts = await fetchAllPages((from, to) => supabase
        .from('majordhome_contracts')
        .select('id, status, frequency, amount, current_year_visit_status')
        .eq('org_id', orgId)
        .neq('status', 'archived')
        .order('id')
        .range(from, to));

      const activeContracts = allContracts.filter((c) => c.status === 'active');
      const cancelledContracts = allContracts.filter((c) => c.status === 'cancelled');

      // Comptages visites basés sur current_year_visit_status (colonne calculée de la vue)
      // Un refus du client n'est ni fait ni à faire (compterVisitesAnnee) : il sort
      // des visites restantes ET du dénominateur du taux de réalisation.
      const compte = compterVisitesAnnee(activeContracts);
      const visitsDone = compte.realises;
      const visitsRefused = compte.refuses;
      const visitsScheduled = activeContracts.filter((c) => c.current_year_visit_status === 'scheduled').length;
      const visitesRestantes = Math.max(0, compte.aFaire - visitsScheduled);

      const totalRevenue = activeContracts.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);

      // Stats par fréquence
      const byType = {};
      for (const c of activeContracts) {
        const freq = c.frequency || 'annuel';
        const label = CONTRACT_FREQUENCIES.find(f => f.value === freq)?.label || freq;
        if (!byType[label]) byType[label] = { type: label, count: 0, revenue: 0, visitsDone: 0 };
        byType[label].count++;
        byType[label].revenue += Number(c.amount) || 0;
        if (c.current_year_visit_status === 'completed') {
          byType[label].visitsDone++;
        }
      }

      return {
        data: {
          totalContracts: allContracts.length,
          openContracts: activeContracts.length,
          closedContracts: cancelledContracts.length,
          totalRevenue,
          visitsDone,
          visitsRefused,
          visitesRestantes,
          completionRate: compte.tauxRealisation,
          byType: Object.values(byType).sort((a, b) => b.count - a.count),
        },
        error: null,
      };
    } catch (error) {
      logger.error('[entretiensService] getStats error:', error);
      return { data: null, error };
    }
  },

  /**
   * Parc sous contrat (Dashboard) : lignes brutes de la vue
   * `majordhome_contract_parc` pour les contrats ACTIFS de l'org — 1 ligne par
   * (contrat, équipement lié), `equipment_id` NULL pour un contrat sans
   * équipement. L'agrégation est faite par `agregerParc` (src/lib/parcSousContrat.js).
   * Pagination explicite : PostgREST plafonne une réponse à 1000 lignes, le
   * parc dépassera ce seuil (objectif 800 contrats).
   */
  async getParcSousContrat(orgId) {
    try {
      if (!orgId) throw new Error('[entretiensService] orgId requis');
      const PAGE = 1000;
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('majordhome_contract_parc')
          .select('contract_id, contract_number, client_id, client_name, client_city, equipment_id, equipment_type_id, category_id, brand, model')
          .eq('org_id', orgId)
          .eq('contract_status', 'active')
          .order('contract_id')
          .range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < PAGE) break;
      }
      return { data: rows, error: null };
    } catch (error) {
      logger.error('[entretiensService] getParcSousContrat error:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // SECTEURS (vue groupée par code postal)
  // ==========================================================================

  /**
   * Contrats groupés par code postal client pour vue secteurs
   */
  async getContractsBySector(orgId, { status = 'active' } = {}) {
    try {
      let query = supabase
        .from('majordhome_contracts')
        .select('*')
        .eq('org_id', orgId)
        .order('client_postal_code', { ascending: true, nullsFirst: false })
        .order('client_name', { ascending: true, nullsFirst: false });

      if (status) {
        query = query.eq('status', status);
      } else {
        query = query.neq('status', 'archived');
      }

      const { data, error } = await query;

      if (error) {
        logger.error('[entretiensService] getContractsBySector error:', error);
        return { data: [], error };
      }

      const contracts = data || [];

      // Rattacher les coordonnées client (la vue majordhome_contracts ne les expose
      // pas). Les ids sont déjà scopés à l'org via la requête contrats ci-dessus ;
      // la lecture clients est en plus scopée par RLS (security_invoker).
      const clientIds = [...new Set(contracts.map((c) => c.client_id).filter(Boolean))];
      const coordsMap = new Map();
      if (clientIds.length) {
        const { data: coordRows } = await supabase
          .from('majordhome_clients')
          .select('id, latitude, longitude')
          .in('id', clientIds);
        for (const r of coordRows || []) coordsMap.set(r.id, r);
      }

      // Grouper par code postal client
      const sectors = {};
      for (const contract of contracts) {
        const cp = (contract.client_postal_code || '').trim() || 'Inconnu';
        const city = contract.client_city || '';
        const co = coordsMap.get(contract.client_id);
        contract.client_latitude = co?.latitude ?? null;
        contract.client_longitude = co?.longitude ?? null;

        if (!sectors[cp]) {
          sectors[cp] = {
            codePostal: cp,
            commune: city,
            contracts: [],
            totalContracts: 0,
            visitsDone: 0,
            visitsRefused: 0,
            visitsPending: 0,
          };
        }

        sectors[cp].contracts.push(contract);
        sectors[cp].totalContracts++;

        // Basé sur current_year_visit_status : réalisé, refusé par le client (ni
        // fait ni à faire), sinon à faire.
        const statut = statutVisiteAnnee(contract);
        if (statut === 'realise') sectors[cp].visitsDone++;
        else if (statut === 'refuse') sectors[cp].visitsRefused++;
        else sectors[cp].visitsPending++;
      }

      // Trier par visites à faire (décroissant)
      const sortedSectors = Object.values(sectors).sort(
        (a, b) => b.visitsPending - a.visitsPending || a.codePostal.localeCompare(b.codePostal),
      );

      // Regroupement en grands secteurs géographiques (partition par CP, rayon 15 km).
      // On annote chaque secteur CP avec son grand secteur ; la forme de retour
      // (tableau de secteurs CP) reste inchangée pour le hook/la page.
      // Nommage des grands secteurs par la ville la plus peuplée (cache org-scoped ;
      // dégradation gracieuse → nommage par nb de contrats si l'API échoue).
      const cityPopulation = await fetchCityPopulations(
        sortedSectors.map((s) => s.codePostal),
        orgId,
      );
      const groups = clusterSectorsByProximity(sortedSectors, { radiusKm: 15, cityPopulation });
      // Une seule écriture par secteur : le nom vient d'une ville saisie sur une fiche
      // client (« ALBI » ou « Albi » selon la fiche). Même règle que le moteur côté
      // serveur (secteursDepuisContrats) — c'est ce nom qui est figé sur les RDV.
      const cpToGroup = new Map();
      groups.forEach((g, idx) => {
        const name = g.name === 'Non localisé' ? g.name : normaliserSecteur(g.name);
        for (const cp of g.codePostals) cpToGroup.set(cp, { id: g.id, name, order: idx });
      });
      for (const sector of sortedSectors) {
        const g = cpToGroup.get(sector.codePostal) || {
          id: 'non-localise', name: 'Non localisé', order: groups.length,
        };
        sector.grandSecteurId = g.id;
        sector.grandSecteurName = g.name;
        sector.grandSecteurOrder = g.order;
      }

      return { data: sortedSectors, error: null };
    } catch (error) {
      logger.error('[entretiensService] getContractsBySector exception:', error);
      return { data: [], error };
    }
  },

  /**
   * Maps CP→grand secteur et clientId→grand secteur, dérivées du MÊME clustering
   * que la Programmation (getContractsBySector). Mémoïsées 30 min. Sert à figer
   * (« photo ») le grand secteur sur un RDV à sa création — sans recalcul live.
   */
  async getGrandSecteurMaps(orgId) {
    if (!orgId) return { byClient: new Map(), byCp: new Map() };
    if (
      _gsMapCache.orgId === orgId &&
      _gsMapCache.byClient &&
      Date.now() - _gsMapCache.ts < GS_MAP_TTL_MS
    ) {
      return { byClient: _gsMapCache.byClient, byCp: _gsMapCache.byCp };
    }
    const { data: sectors } = await this.getContractsBySector(orgId);
    const byClient = new Map();
    const byCp = new Map();
    for (const s of sectors || []) {
      const name = s.grandSecteurName;
      if (!name || name === 'Non localisé') continue;
      const cp = String(s.codePostal || '').trim();
      if (cp) byCp.set(cp, name);
      for (const c of s.contracts || []) {
        if (c.client_id) byClient.set(c.client_id, name);
      }
    }
    _gsMapCache = { orgId, ts: Date.now(), byClient, byCp };
    return { byClient, byCp };
  },

  // ==========================================================================
  // VISITES — LECTURE
  // ==========================================================================

  /**
   * Historique des visites pour un contrat
   */
  async getVisitsForContract(contractId) {
    try {

      const { data, error } = await supabase
        .from('majordhome_maintenance_visits')
        .select('*')
        .eq('contract_id', contractId)
        .order('visit_year', { ascending: false });

      if (error) {
        logger.error('[entretiensService] getVisitsForContract error:', error);
        return { data: [], error };
      }

      return { data: data || [], error: null };
    } catch (error) {
      logger.error('[entretiensService] getVisitsForContract exception:', error);
      return { data: [], error };
    }
  },

  // ==========================================================================
  // VISITES — ÉCRITURE
  // ==========================================================================

  /**
   * Enregistrer / marquer une visite comme effectuée
   * Check existing + insert ou update (upsert non supporté sur les vues PostgreSQL)
   */
  async recordVisit({ contractId, orgId, year, visitDate, status, technicianId, technicianName, notes, userId }) {
    try {

      // Vérifier si une visite existe déjà pour ce contrat + année
      const { data: existing } = await supabase
        .from('majordhome_maintenance_visits')
        .select('id')
        .eq('contract_id', contractId)
        .eq('visit_year', year)
        .maybeSingle();

      const visitData = {
        contract_id: contractId,
        org_id: orgId,
        visit_year: year,
        visit_date: visitDate || aujourdhuiIso(),
        status: status || 'completed',
        technician_id: technicianId || null,
        technician_name: technicianName || null,
        notes: notes || null,
        created_by: userId || null,
        updated_at: new Date().toISOString(),
      };

      let data, error;

      if (existing?.id) {
        // Mise à jour de la visite existante
        ({ data, error } = await supabase
          .from('majordhome_maintenance_visits')
          .update(visitData)
          .eq('id', existing.id)
          .select()
          .single());
      } else {
        // Création nouvelle visite
        ({ data, error } = await supabase
          .from('majordhome_maintenance_visits')
          .insert(visitData)
          .select()
          .single());
      }

      if (error) {
        logger.error('[entretiensService] recordVisit error:', error);
        return { data: null, error };
      }

      // Année courante + Passage réalisé → carte Kanban en Réalisé si elle n'existe
      // pas encore (le trigger DB couvre la carte existante). Jamais de RDV Planning.
      // Année passée : pas de Kanban (chaînage annuel via maintenance_visits suffit).
      const currentYear = new Date().getFullYear();
      if (status === 'completed' && year === currentYear && data) {
        try {
          await ensureRealisedCardForVisit({
            contractId,
            visitDate: visitData.visit_date,
            notes,
            userId,
          });
        } catch (cascadeErr) {
          logger.error('[entretiensService] Kanban sync error:', cascadeErr);
        }
      }

      return { data, error: null };
    } catch (error) {
      logger.error('[entretiensService] recordVisit exception:', error);
      return { data: null, error };
    }
  },

  /**
   * Mettre à jour le statut d'une visite
   */
  async updateVisitStatus(visitId, status, notes) {
    try {

      const { data, error } = await supabase
        .from('majordhome_maintenance_visits')
        .update({
          status,
          notes: notes || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', visitId)
        .select()
        .single();

      if (error) {
        logger.error('[entretiensService] updateVisitStatus error:', error);
        return { data: null, error };
      }

      return { data, error: null };
    } catch (error) {
      logger.error('[entretiensService] updateVisitStatus exception:', error);
      return { data: null, error };
    }
  },

  /**
   * Effacer une visite saisie par erreur (la ligne de l'année repasse « En attente »).
   * RPC `maintenance_visit_clear` : une visite réalisée de l'année en cours remet aussi la
   * carte Kanban à sa place (Planifié si un RDV lui est lié, sinon À planifier) ; refus si la
   * carte est facturée ou porte un certificat signé (la visite vient du terrain).
   * Un DELETE direct ne suffirait pas : le trigger `sync_intervention_from_visit` ne joue pas
   * sur DELETE, la carte resterait Réalisé sans visite (incident 2026-09-11).
   */
  async clearVisit(visitId) {
    const MESSAGES = {
      visite_facturee: "Cet entretien est facturé : la visite ne peut pas être effacée depuis la fiche.",
      certificat_signe: "Un certificat signé est rattaché à cet entretien : la visite vient du terrain et ne s'efface pas d'ici.",
      not_authorized: "Vous n'avez pas le droit de modifier les visites de ce contrat.",
      visit_not_found: 'Cette visite a déjà été effacée.',
    };
    try {
      const { data, error } = await supabase.rpc('maintenance_visit_clear', { p_visit_id: visitId });
      if (error) {
        logger.error('[entretiensService] clearVisit error:', error);
        const message = MESSAGES[error.message] || error.message || "Erreur lors de l'effacement de la visite";
        return { data: null, error: new Error(message) };
      }
      return { data, error: null };
    } catch (error) {
      logger.error('[entretiensService] clearVisit exception:', error);
      return { data: null, error };
    }
  },

  // ==========================================================================
  // CONTRAT PDF — Génération via N8N
  // ==========================================================================

  /**
   * Déclenche l'email de confirmation du contrat signé via l'edge function
   * Supabase `contract-signed-notify` (remplace l'ancien workflow N8N
   * "Mayer - Entretien Contrat", désactivé 2026-05-21).
   *
   * L'edge function charge contract + org settings + template `contrat_signature_confirm`
   * depuis la DB, télécharge le PDF, et envoie via Resend avec PDF en pièce jointe.
   * Logue dans mailing_logs. Multi-tenant via core.organizations.settings.
   *
   * @param {Object} contractData - Objet contrat (au minimum { id })
   * @returns {{ success, error }}
   */
  async triggerContractPdf(contractData) {
    if (!contractData?.id) throw new Error('[entretiensService] contractData requis');

    try {
      const { data, error } = await supabase.functions.invoke('contract-signed-notify', {
        body: { contract_id: contractData.id },
      });

      if (error) {
        logger.error('[entretiensService] contract-signed-notify error:', error);
        return { success: false, error };
      }
      if (data?.success === false) {
        logger.error('[entretiensService] contract-signed-notify failed:', data?.error);
        return { success: false, error: new Error(data?.error || 'Edge function échec') };
      }
      return { success: true, error: null, providerId: data?.provider_id, sentTo: data?.sent_to };
    } catch (err) {
      logger.error('[entretiensService] triggerContractPdf error:', err);
      return { success: false, error: err };
    }
  },

  // Ancien code N8N — remplacé par contract-signed-notify (commenté pour rollback)
  // si la migration vers l'edge function pose problème.
  async _legacyTriggerContractPdfN8n(contractData) {
    if (!contractData?.id) throw new Error('[entretiensService] contractData requis');

    const webhookUrl = import.meta.env.VITE_N8N_WEBHOOK_CONTRACT_PDF;
    if (!webhookUrl) {
      logger.error('[entretiensService] VITE_N8N_WEBHOOK_CONTRACT_PDF non configuré');
      return { success: false, error: new Error('Webhook contrat PDF non configuré') };
    }

    try {
      const { data: links } = await supabase
        .from('majordhome_contract_equipments')
        .select('equipment_id')
        .eq('contract_id', contractData.id);

      let details = [];
      if (links?.length > 0) {
        const equipmentIds = links.map((l) => l.equipment_id);
        const { data: equipments } = await supabase
          .from('majordhome_equipments')
          .select('equipment_type_id')
          .in('id', equipmentIds);

        const { data: equipTypes } = await supabase
          .from('majordhome_pricing_equipment_types')
          .select('id, label, has_unit_pricing, included_units, unit_label')
          .eq('is_active', true);

        const zoneId = contractData.zone_id;
        let rateMap = {};
        if (zoneId) {
          const { data: rates } = await supabase
            .from('majordhome_pricing_rates')
            .select('equipment_type_id, price, unit_price')
            .eq('zone_id', zoneId);
          for (const r of rates || []) {
            rateMap[r.equipment_type_id] = r;
          }
        }

        const typeMap = {};
        for (const et of equipTypes || []) typeMap[et.id] = et;

        const grouped = {};
        for (const eq of equipments || []) {
          const etId = eq.equipment_type_id;
          if (!etId) continue;
          if (!grouped[etId]) grouped[etId] = { typeId: etId, quantity: 0 };
          grouped[etId].quantity += 1;
        }

        details = Object.values(grouped).map((g) => {
          const et = typeMap[g.typeId];
          const rate = rateMap[g.typeId];
          const basePrice = rate ? parseFloat(rate.price) || 0 : 0;
          const unitPrice = rate ? parseFloat(rate.unit_price) || 0 : 0;
          const pricePerUnit = basePrice > 0 ? basePrice : unitPrice;
          const lineTotal = g.quantity * pricePerUnit;
          return {
            label: et?.label || 'Équipement',
            price: lineTotal,
            quantity: g.quantity,
          };
        });
      }

      const nameParts = (contractData.client_name || '').trim().split(/\s+/);
      const prenom = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : '';
      const nom = nameParts.length > 0 ? nameParts[nameParts.length - 1] : '';

      const discountPct = parseFloat(contractData.discount_percent) || 0;
      const discountLabel = discountPct > 0
        ? `Remise multi-équipements (-${discountPct}%)`
        : '';

      const payload = {
        nom,
        prenom,
        email: contractData.client_email || '',
        telephone: contractData.client_phone || '',
        adresse: contractData.client_address || '',
        codePostal: contractData.client_postal_code || '',
        ville: contractData.client_city || '',
        details,
        estimationTTC: parseFloat(contractData.amount) || 0,
        zone: '',
        discountLabel,
        message: contractData.notes || '',
        service: "Contrat d'entretien",
        requestType: 'entretien',
        contract_id: contractData.id,
        source: contractData.source || 'app',
      };


      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        logger.error('[entretiensService] triggerContractPdf HTTP error:', response.status, errorText);
        return { success: false, error: new Error(`HTTP ${response.status}: ${errorText}`) };
      }

      const result = await response.json();
      return { success: result.success !== false, error: null };
    } catch (err) {
      logger.error('[entretiensService] triggerContractPdf error:', err);
      return { success: false, error: err };
    }
  },

  /**
   * Récupère l'URL signée du PDF contrat depuis Supabase Storage
   * @param {string} pdfPath - Chemin dans le bucket 'contracts'
   * @returns {{ url, error }}
   */
  async getContractPdfUrl(pdfPath) {
    if (!pdfPath) return { url: null, error: new Error('pdfPath requis') };

    try {
      const { data, error } = await supabase.storage
        .from('contracts')
        .createSignedUrl(pdfPath, 3600); // 1h

      if (error) throw error;
      return { url: data.signedUrl, error: null };
    } catch (error) {
      logger.error('[entretiensService] getContractPdfUrl error:', error);
      return { url: null, error };
    }
  },
};
