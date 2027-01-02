/**
 * appointmentActivation.service.js - Arpet
 * ============================================================================
 * Bloc A — Geste d'« activation » de prise de RDV.
 *
 * Résout la carte (work item) à laquelle rattacher un RDV, déterminée par son TYPE :
 *   - maintenance / service -> intervention entretien/SAV (matérialise si absente ;
 *     entretien = contrat actif obligatoire, refus `contrat_requis_entretien` sinon)
 *   - rdv_technical / rdv_agency (Visite Technique) -> lead pipeline (réutilise la carte
 *     « en sommeil » du client en dédup, jamais de doublon ; pas de formulaire prospect)
 *   - installation -> rien ici (la carte chantier pré-existe, rattachée en passthrough
 *     depuis le Kanban Chantier ; interdite depuis la fiche client)
 *   - other / leave (Congés) -> aucun work item (créneau calendrier pur)
 *
 * Ne crée JAMAIS de prospect : ce cas (walk-in inconnu sans fiche) est géré en amont
 * dans EventModal, seul endroit où un vrai lead prospect est créé.
 * ============================================================================
 */

import { supabase } from '@/lib/supabaseClient';
import { ensureEntretienCard } from '@services/entretiens.service';
import { leadsService } from '@services/leads.service';
import { FREE_TYPES } from '@services/appointments.service';
import { rattachementExplicite } from '@/lib/eventForm';

const RDV_PLANIFIE_STATUS_ID = 'e23d04b8-da2e-4477-8e1c-b92868b682ae';
const STATUS_GAGNE = 'c717780c-0ba7-4bf1-9e1e-5f014c1e9e2f';
const STATUS_PERDU = 'e0419cea-d0fe-4be5-aba4-56197b2fd4fb';
// Source « Client Existant » : marque les leads matérialisés depuis une fiche client
// (activation VT), pour les distinguer des vrais prospects entrants.
const SOURCE_CLIENT_EXISTANT = '1c4d75fb-4cc0-4d2f-b49f-b8b000d10c83';

/**
 * @param {Object} p
 * @param {string} p.orgId - core org_id
 * @param {string} [p.userId]
 * @param {string} p.type - appointment_type
 * @param {string|null} [p.clientId]
 * @param {string|null} [p.leadId] - rattachement explicite (depuis un kanban)
 * @param {string|null} [p.interventionId] - rattachement explicite (depuis le kanban entretien)
 * @returns {Promise<{ lead_id?: string|null, intervention_id?: string|null, error?: string }>}
 */
export async function resolveCardForAppointment({
  orgId,
  userId = null,
  type,
  clientId = null,
  leadId = null,
  interventionId = null,
}) {
  // 1. Rattachement explicite (kanban, lead sélectionné) -> passthrough
  const explicite = rattachementExplicite({ type, leadId, interventionId });
  if (explicite) return explicite;

  // 1bis. Bouclage R2 : rattachement STRICT à une carte pipeline existante. Le leadId
  // est toujours fourni via la sélection lead-only de l'EventModal (passthrough ci-dessus).
  // Si on arrive ici sans leadId, l'UI a laissé passer un R2 orphelin -> refus explicite,
  // JAMAIS de création de lead (c'est tout l'intérêt du motif : zéro doublon).
  if (type === 'rdv_closing') return { error: 'bouclage_requiert_carte' };

  // 2. Type calendaire pur (« Autre », « Congés ») : jamais de carte
  if (FREE_TYPES.includes(type)) return {};

  // 3. Entretien / SAV -> intervention (matérialise si absente)
  if (type === 'maintenance' || type === 'service') {
    if (!clientId) return { error: 'client_requis_entretien' };
    const { data: contract, error: contractError } = await supabase
      .from('majordhome_contracts')
      .select('id')
      .eq('client_id', clientId)
      .eq('status', 'active')
      .maybeSingle();
    if (contractError) return { error: contractError };
    // Pas d'entretien sans contrat (Eric, 2026-10-04 : le suivi N+1 passe toujours par
    // un contrat). Sans cette garde, un RDV retypé « Entretien » fabriquait une carte
    // sans contrat qui retombait en « À planifier » à la suppression du RDV (FREITAS).
    if (type === 'maintenance' && !contract?.id) return { error: 'contrat_requis_entretien' };
    const interventionType = type === 'service' ? 'sav' : 'entretien';
    const { interventionId: iid, error } = await ensureEntretienCard({
      clientId,
      contractId: contract?.id || null,
      userId,
      interventionType,
    });
    if (error) return { error };
    return { intervention_id: iid };
  }

  // 4. Visite Technique -> lead pipeline (dédup carte « en sommeil » du client)
  if (type === 'rdv_technical' || type === 'rdv_agency') {
    // Walk-in inconnu sans fiche : géré en amont (création prospect explicite)
    if (!clientId) return {};

    // Réutiliser un lead ACTIF du client (ni Gagné ni Perdu) -> jamais de doublon, même si ce lead est
    // suivi par un autre et que je ne le vois pas : la vue du planning le dit sans montrer l'affaire.
    const { data: activeLead, error: lectureError } = await supabase
      .from('majordhome_leads_rdv')
      .select('id')
      .eq('client_id', clientId)
      .eq('is_deleted', false)
      .not('status_id', 'in', `(${STATUS_GAGNE},${STATUS_PERDU})`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lectureError) return { error: 'lead_read_failed' };
    if (activeLead?.id) return { lead_id: activeLead.id };

    // Sinon matérialiser UNE carte liée au client (pas de formulaire prospect).
    // Recopier nom + contact du client pour que la carte soit identifiable et
    // recherchable dans le pipeline (sinon lead sans nom = carte fantôme invisible).
    const { data: client } = await supabase
      .from('majordhome_clients')
      .select('first_name, last_name, phone, email, address, postal_code, city')
      .eq('id', clientId)
      .maybeSingle();
    const { data, error } = await leadsService.createLead({
      orgId,
      userId,
      client_id: clientId,
      first_name: client?.first_name || null,
      last_name: client?.last_name || null,
      phone: client?.phone || null,
      email: client?.email || null,
      address: client?.address || null,
      postal_code: client?.postal_code || null,
      city: client?.city || null,
      source_id: SOURCE_CLIENT_EXISTANT,
      status_id: RDV_PLANIFIE_STATUS_ID,
      notes: 'Carte client activée via prise de RDV',
    });
    if (error) return { error: 'lead_create_failed' };
    return { lead_id: data?.id };
  }

  // 5. installation (sans rattachement explicite) ou type inconnu -> aucun work item.
  //    L'installation ne se prend que depuis le Kanban Chantier (passthrough leadId).
  return {};
}

export default { resolveCardForAppointment };
