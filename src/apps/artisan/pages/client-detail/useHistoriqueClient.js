/**
 * useHistoriqueClient — l'historique de la fiche client, mis en forme une seule fois
 * pour l'onglet Échanges (`TabTimeline`, liste complète) et le Résumé (`TabResume`,
 * dernières entrées). Aucune requête propre : il compose les hooks existants (journal
 * d'audit, anciennes activités, équipements et interventions du client pour nommer
 * les sujets, référentiel d'équipements, résolveurs d'ids).
 *
 * Mise en forme : `buildAuditEntry` / `mergeTimeline` (src/lib/auditTrail.js, pur).
 * Seule chose sautée : la création et la purge des lignes par équipement d'un
 * entretien (`estEcritureMecanique`), posées et retirées par la planification.
 */

import { ORIGINES_SAV as ORIGINES } from '@/lib/kanbanEntretienSav';
import { useMemo, useCallback } from 'react';
import { useClientActivities, useClientAuditTrail, useClientEquipments } from '@hooks/useClients';
import { useFichesAbsorbees, useEtatFusionDe } from '@hooks/useClientMerge';
import { casseTitre } from '@/lib/clientsAffichage';
import { useAuditResolvers } from '@hooks/useAuditResolvers';
import { useProjectInterventions } from '@hooks/useInterventions';
import { useEquipmentReferential } from '@hooks/useEquipmentReferential';
import { CLIENT_CATEGORIES, HOUSING_TYPES, LEAD_SOURCES } from '@services/clients.service';
import { CONTRACT_STATUSES, CONTRACT_FREQUENCIES, MAINTENANCE_MONTHS } from '@services/contracts.service';
import { INTERVENTION_TYPES } from '@services/interventions.service';
import { ENTRETIEN_STATUSES, SAV_STATUSES, DEVIS_STATUSES, PARTS_ORDER_STATUSES } from '@services/sav.service';
import { SAV_URGENCES } from '@/lib/savUrgency';
import { buildAuditEntry, mergeTimeline, toNameMap, estEcritureMecanique, sujetIntervention } from '@/lib/auditTrail';
import { libelleEquipement } from '@/lib/equipmentReferential';

/** Codes d'une carte Entretien / SAV qui n'ont pas de référentiel exporté ailleurs. */
const STATUTS_TECHNIQUES = new Map([
  ['scheduled', 'Planifié'], ['in_progress', 'En cours'], ['completed', 'Terminé'],
  ['cancelled', 'Annulé'], ['on_hold', 'En attente'], ['no_show', 'Absent'],
]);
const ORIGINES_SAV = new Map(ORIGINES.map((o) => [o.value, o.label]));

/**
 * @param {string} clientId
 * @param {string|null} projectId
 * @returns {{ timeline: Array<object>, truncated: boolean, isLoading: boolean, auditError: unknown, activitiesError: unknown, refresh: Function }}
 */
export function useHistoriqueClient(clientId, projectId) {
  const { activities, isLoading: loadingActivities, error: activitiesError, refresh: refreshActivities } = useClientActivities(clientId);
  // Fiches absorbées par une fusion : leur historique suit la fiche. Liste inconnue (chargement,
  // erreur) : la fiche seule est lue, et l'erreur se dit dans le bandeau de l'historique.
  const { fiches: absorbees, error: absorbeesError } = useFichesAbsorbees(clientId);
  const autresIds = useMemo(() => (absorbees ?? []).map((f) => f.id), [absorbees]);
  const { rows, truncated, isLoading: loadingAudit, error: auditTrailError, refresh: refreshAudit } = useClientAuditTrail(clientId, autresIds);
  const auditError = auditTrailError || absorbeesError;
  // Fiche absorbée : « Fusionnée dans » se lit avec le nom de la fiche qui reste (lu seulement si le journal le porte).
  const porteFusion = rows.some((r) => r.table_name === 'clients' && r.record_id === clientId && r.changed_fields?.includes('merged_into'));
  const { fusion } = useEtatFusionDe(clientId, porteFusion);
  const ficheQuiReste = useMemo(() => {
    const s = fusion?.survivant;
    if (!fusion?.mergedInto || !s) return new Map();
    return new Map([[String(fusion.mergedInto), `${casseTitre(s.display_name || 'Fiche')}${s.client_number ? ` (${s.client_number})` : ''}`]]);
  }, [fusion]);
  const { equipments } = useClientEquipments(clientId);
  const { interventions } = useProjectInterventions(projectId);
  const { categories, index: referentiel } = useEquipmentReferential();
  const baseResolvers = useAuditResolvers();

  const libellesEquipements = useMemo(() => new Map(equipments.map((e) => [
    String(e.id),
    [libelleEquipement(e, referentiel), [e.brand, e.model].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
  ])), [equipments, referentiel]);

  // Une modification ne porte que les champs changés : pour dire « SAV », « Entretien » ou
  // « Certificat · tel équipement », on lit l'intervention dans la liste du client.
  const interventionsById = useMemo(() => new Map(interventions.map((i) => [i.id, i])), [interventions]);
  const subjectOf = useCallback((row) => {
    const connue = interventionsById.get(row.record_id) || null;
    const equipementId = connue?.equipment_id ?? row.new_values?.equipment_id ?? row.old_values?.equipment_id ?? null;
    return sujetIntervention(row, connue, equipementId ? libellesEquipements.get(String(equipementId)) || null : null);
  }, [interventionsById, libellesEquipements]);

  // ids → libellés. Une clé `table.champ` prime sur `champ` : « statut » n'a pas le même
  // sens pour un RDV et pour un contrat.
  const resolvers = useMemo(() => ({
    ...baseResolvers,
    category_id: toNameMap(categories),
    equipment_id: libellesEquipements,
    'contracts.status': toNameMap(CONTRACT_STATUSES, 'value'),
    'contracts.frequency': toNameMap(CONTRACT_FREQUENCIES, 'value'),
    'contracts.maintenance_month': toNameMap(MAINTENANCE_MONTHS, 'value'),
    'clients.client_category': toNameMap(CLIENT_CATEGORIES, 'value'),
    'clients.housing_type': toNameMap(HOUSING_TYPES, 'value'),
    'clients.lead_source': toNameMap(LEAD_SOURCES, 'value'),
    'clients.merged_into': ficheQuiReste,
    'interventions.intervention_type': toNameMap(INTERVENTION_TYPES, 'value'),
    'interventions.workflow_status': toNameMap([...ENTRETIEN_STATUSES, ...SAV_STATUSES], 'value'),
    'interventions.status': STATUTS_TECHNIQUES,
    'interventions.sav_urgency': toNameMap(SAV_URGENCES, 'value'),
    'interventions.sav_origin': ORIGINES_SAV,
    'interventions.devis_status': toNameMap(DEVIS_STATUSES, 'value'),
    'interventions.parts_order_status': toNameMap(PARTS_ORDER_STATUSES, 'value'),
  }), [baseResolvers, categories, libellesEquipements, ficheQuiReste]);

  const timeline = useMemo(
    () => mergeTimeline(
      activities,
      rows.filter((row) => !estEcritureMecanique(row, clientId)).map((row) => buildAuditEntry(row, { resolvers, subjectOf })),
    ),
    [activities, rows, resolvers, subjectOf, clientId],
  );

  const refresh = useCallback(() => { refreshAudit(); refreshActivities(); }, [refreshAudit, refreshActivities]);

  return {
    timeline,
    truncated,
    isLoading: loadingActivities || loadingAudit,
    auditError,
    activitiesError,
    refresh,
  };
}
