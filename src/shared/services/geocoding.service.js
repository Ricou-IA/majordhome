/**
 * geocoding.service.js
 * Service de géocodage via api-adresse.data.gouv.fr (gratuit, illimité)
 * Utilisé pour :
 *  - Géocoder une adresse en lat/lng (clients + leads)
 *  - Batch géocodage des clients existants
 *  - Auto-géocodage à la saisie dans ClientModal et LeadModal
 *  - Détection zone + auto-assignation commercial pour les leads
 *
 * @version 2.0.0
 */

import { supabase } from '@/lib/supabaseClient';
import * as turf from '@turf/turf';
import { logger } from '@lib/logger';
import { ZONE_HORS, zoneDuPoint } from '@/lib/territoire-config';

const API_BASE = 'https://api-adresse.data.gouv.fr';

// ============================================================================
// GÉOCODAGE UNITAIRE
// ============================================================================

/**
 * Géocode une adresse française complète
 * @param {string} address - Adresse rue
 * @param {string} postalCode - Code postal
 * @param {string} city - Ville
 * @returns {{ lat: number, lng: number, score: number, label: string } | null}
 */
export async function geocodeAddress(address, postalCode, city) {
  try {
    // Construire la requête
    const parts = [address, postalCode, city].filter(Boolean);
    const q = parts.join(' ');

    if (!q || q.trim().length < 5) return null;

    const params = new URLSearchParams({
      q,
      limit: '1',
    });

    // Ajouter le code postal comme filtre si disponible
    if (postalCode) {
      params.set('postcode', postalCode);
    }

    const res = await fetch(`${API_BASE}/search/?${params}`);
    if (!res.ok) {
      logger.warn('[geocoding] API error:', res.status);
      return null;
    }

    const data = await res.json();

    if (!data.features || data.features.length === 0) {
      logger.warn('[geocoding] Aucun résultat pour:', q);
      return null;
    }

    const feature = data.features[0];
    const [lng, lat] = feature.geometry.coordinates;
    const score = feature.properties.score;
    const label = feature.properties.label;

    // Seuil de confiance minimal
    if (score < 0.3) {
      logger.warn('[geocoding] Score trop faible:', score, 'pour', q);
      return null;
    }

    return { lat, lng, score, label };
  } catch (error) {
    logger.error('[geocoding] Erreur:', error);
    return null;
  }
}

// ============================================================================
// SAISIE ASSISTÉE (BAN) — 2026-09-12
// L'adresse est validée AU MOMENT de la saisie (BanAddressInput) : une
// suggestion choisie remonte lat/lng + précision ; si l'adresse exacte n'existe
// pas, l'utilisateur localise au moins la COMMUNE (centroïde, précision
// « municipality » — suffisant pour les tournées, décision produit).
// ============================================================================

/**
 * Suggestions BAN pour l'autocomplétion.
 * @param {string} q
 * @param {{ postcode?: string, limit?: number }} [options]
 * @returns {Promise<Array<{ label, name, postcode, city, citycode, lat, lng,
 *   type: 'housenumber'|'street'|'locality'|'municipality', score }>>}  [] si trop court / erreur
 */
export async function suggestAddresses(q, { postcode, limit = 5 } = {}) {
  const query = String(q || '').trim();
  if (query.length < 3) return [];
  const params = new URLSearchParams({ q: query, limit: String(limit), autocomplete: '1' });
  if (postcode && /^\d{5}$/.test(postcode)) params.set('postcode', postcode);
  try {
    const res = await fetch(`${API_BASE}/search/?${params}`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.features || []).map((f) => {
      const p = f.properties;
      const [lng, lat] = f.geometry.coordinates;
      return {
        label: p.label, name: p.name, postcode: p.postcode, city: p.city, citycode: p.citycode,
        lat, lng, type: p.type, score: p.score,
      };
    });
  } catch (err) {
    logger.warn('[geocoding] suggestAddresses', err);
    return [];
  }
}

/**
 * Centroïde d'une commune (précision « municipality ») — le filet quand
 * l'adresse exacte n'existe pas dans la BAN.
 * @returns {Promise<{ lat, lng, label, postcode, city } | null>}
 */
export async function geocodeCommune(postalCode, city) {
  const q = String(city || postalCode || '').trim();
  if (!q) return null;
  const params = new URLSearchParams({ q, type: 'municipality', limit: '1' });
  if (postalCode && /^\d{5}$/.test(postalCode)) params.set('postcode', postalCode);
  try {
    const res = await fetch(`${API_BASE}/search/?${params}`);
    if (!res.ok) return null;
    const f = (await res.json()).features?.[0];
    if (!f || (f.properties.score ?? 0) < 0.3) return null;
    const [lng, lat] = f.geometry.coordinates;
    return { lat, lng, label: f.properties.label, postcode: f.properties.postcode, city: f.properties.city };
  } catch (err) {
    logger.warn('[geocoding] geocodeCommune', err);
    return null;
  }
}

/**
 * Coordonnées choisies à la saisie (BAN) — RPC `client_set_location`
 * (membership-checked), jamais un UPDATE direct : la vue majordhome_clients
 * n'expose pas address_precision. Écrit APRÈS l'adresse (le trigger
 * reset_geocode_on_address_change efface les coordonnées quand l'adresse change).
 * @returns {Promise<{ error: Error|null }>}
 */
export async function setClientLocation({ clientId, lat, lng, precision }) {
  const { error } = await supabase.rpc('client_set_location', {
    p_client_id: clientId, p_lat: lat, p_lng: lng, p_precision: precision ?? null,
  });
  if (error) logger.error('[geocoding] setClientLocation', error);
  return { error: error || null };
}

// ============================================================================
// MISE À JOUR COORDONNÉES CLIENT
// ============================================================================

/**
 * Met à jour les coordonnées d'un client dans majordhome.clients
 * @param {string} clientId - UUID du client
 * @param {number} lat
 * @param {number} lng
 */
async function updateClientCoordinates(clientId, lat, lng) {
  try {
    const { error } = await supabase
      .from('majordhome_clients')
      .update({
        latitude: lat,
        longitude: lng,
        geocoded_at: new Date().toISOString(),
      })
      .eq('id', clientId);

    if (error) throw error;

    return { success: true, error: null };
  } catch (error) {
    logger.error('[geocoding] Erreur updateClientCoordinates:', error);
    return { success: false, error };
  }
}

/**
 * Géocode et met à jour un client via son project_id (legacy)
 * Le ClientModal utilise le project_id, pas l'id majordhome.clients
 * @param {string} projectId - UUID core.projects
 * @param {string} address
 * @param {string} postalCode
 * @param {string} city
 */
export async function geocodeAndUpdateByProjectId(projectId, address, postalCode, city) {
  const result = await geocodeAddress(address, postalCode, city);
  if (!result) return { success: false, error: 'Géocodage impossible' };

  try {
    const { error } = await supabase
      .from('majordhome_clients')
      .update({
        latitude: result.lat,
        longitude: result.lng,
        geocoded_at: new Date().toISOString(),
      })
      .eq('project_id', projectId);

    if (error) throw error;

    return { success: true, error: null };
  } catch (error) {
    logger.error('[geocoding] Erreur geocodeAndUpdateByProjectId:', error);
    return { success: false, error };
  }
}

// ============================================================================
// BATCH GÉOCODAGE
// ============================================================================

/**
 * Géocode par batch via l'API CSV de api-adresse.data.gouv.fr
 * Plus efficace que les appels unitaires pour > 100 adresses
 *
 * @param {Array<{id: string, address: string, postal_code: string, city: string}>} clients
 * @param {function} onProgress - Callback (processed, total)
 * @returns {{ success: number, failed: number, errors: string[] }}
 */
export async function batchGeocodeClients(clients, onProgress) {
  const results = { success: 0, failed: 0, errors: [] };
  const BATCH_SIZE = 15; // Petit batch pour éviter les timeouts
  const DELAY_MS = 500;  // Pause entre batches

  for (let i = 0; i < clients.length; i += BATCH_SIZE) {
    const batch = clients.slice(i, i + BATCH_SIZE);

    try {
      // Tenter le batch CSV (plus rapide)
      const batchOk = await tryBatchCSV(batch, results);

      if (!batchOk) {
        // Fallback : géocodage unitaire
        await fallbackUnitaire(batch, results);
      }
    } catch (error) {
      logger.error('[geocoding] Erreur batch:', error);
      // Fallback unitaire si erreur
      await fallbackUnitaire(batch, results);
    }

    if (onProgress) {
      onProgress(Math.min(i + BATCH_SIZE, clients.length), clients.length);
    }

    if (i + BATCH_SIZE < clients.length) {
      await new Promise(r => setTimeout(r, DELAY_MS));
    }
  }

  return results;
}

/** Tente le géocodage batch via API CSV. Retourne false si échec. */
async function tryBatchCSV(batch, results) {
  const FETCH_TIMEOUT = 15000;

  const csvLines = ['id,adresse,postcode,city'];
  for (const client of batch) {
    const addr = (client.address || '').replace(/,/g, ' ').replace(/"/g, '');
    const cp = client.postal_code || '';
    const city = (client.city || '').replace(/,/g, ' ').replace(/"/g, '');
    csvLines.push(`${client.id},"${addr}",${cp},"${city}"`);
  }

  const formData = new FormData();
  formData.append('data', new Blob([csvLines.join('\n')], { type: 'text/csv' }), 'addresses.csv');
  formData.append('columns', 'adresse');
  formData.append('postcode', 'postcode');
  formData.append('city_column', 'city');
  formData.append('result_columns', 'result_score,latitude,longitude');

  // Fetch avec timeout
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

  try {
    const res = await fetch(`${API_BASE}/search/csv/`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) return false;

    const csvResult = await res.text();
    const lines = csvResult.split('\n').slice(1);

    for (const line of lines) {
      if (!line.trim()) continue;
      const parts = parseCSVLine(line);
      const id = parts[0];
      const score = parseFloat(parts[parts.length - 3]) || 0;
      const lat = parseFloat(parts[parts.length - 2]);
      const lng = parseFloat(parts[parts.length - 1]);

      if (score >= 0.3 && !isNaN(lat) && !isNaN(lng)) {
        await updateClientCoordinates(id, lat, lng);
        results.success++;
      } else {
        results.failed++;
      }
    }
    return true;
  } catch {
    clearTimeout(timeout);
    return false;
  }
}

/** Géocodage unitaire (fallback quand CSV échoue) */
async function fallbackUnitaire(batch, results) {
  for (const client of batch) {
    try {
      const result = await geocodeAddress(client.address, client.postal_code, client.city);
      if (result && result.score >= 0.3) {
        await updateClientCoordinates(client.id, result.lat, result.lng);
        results.success++;
      } else {
        results.failed++;
      }
    } catch {
      results.failed++;
    }
    await new Promise(r => setTimeout(r, 150)); // Rate limit unitaire
  }
}

/**
 * Parse une ligne CSV en tenant compte des guillemets
 */
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

// ============================================================================
// GÉOCODAGE LEADS
// ============================================================================

/**
 * Géocode par code postal uniquement (centroïde de commune)
 * Utilisé quand seul le CP est connu (début de qualification lead)
 * @param {string} postalCode
 * @returns {{ lat: number, lng: number, score: number, label: string } | null}
 */
async function geocodeByPostalCode(postalCode) {
  try {
    if (!postalCode || postalCode.length < 4) return null;

    const params = new URLSearchParams({
      q: postalCode,
      type: 'municipality',
      postcode: postalCode,
      limit: '1',
    });

    const res = await fetch(`${API_BASE}/search/?${params}`);
    if (!res.ok) {
      logger.warn('[geocoding] API error (CP):', res.status);
      return null;
    }

    const data = await res.json();

    if (!data.features || data.features.length === 0) {
      logger.warn('[geocoding] Aucun résultat pour CP:', postalCode);
      return null;
    }

    const feature = data.features[0];
    const [lng, lat] = feature.geometry.coordinates;
    const score = feature.properties.score;
    const label = feature.properties.label;

    if (score < 0.3) {
      logger.warn('[geocoding] Score CP trop faible:', score, 'pour', postalCode);
      return null;
    }

    return { lat, lng, score, label };
  } catch (error) {
    logger.error('[geocoding] Erreur geocodeByPostalCode:', error);
    return null;
  }
}

/**
 * Géocode une lead : adresse complète si disponible, sinon par code postal
 * @param {string|null} address
 * @param {string|null} postalCode
 * @param {string|null} city
 * @returns {{ lat: number, lng: number, score: number, label: string } | null}
 */
async function geocodeLeadAddress(address, postalCode, city) {
  // Si adresse rue présente → géocodage précis
  if (address && address.trim().length > 3) {
    const result = await geocodeAddress(address, postalCode, city);
    if (result) return result;
  }
  // Fallback : centroïde du code postal
  if (postalCode) {
    return geocodeByPostalCode(postalCode);
  }
  return null;
}

/**
 * Détecte la zone commerciale d'un point : la clé du centre (réglages de l'organisation,
 * `settings.territoire_centers`) dont la zone contient le point. Lit les polygones calculés par
 * useMapZones et gardés dans le navigateur, sous une clé propre à l'organisation.
 *
 * Sans `orgId`, ou sans zones en cache pour cette organisation : `null` (jamais les zones d'une autre).
 *
 * @param {number} lat
 * @param {number} lng
 * @param {string} orgId - organisation (core) du lead
 * @returns {string|null} clé du centre, ou null
 */
function detectLeadZone(lat, lng, orgId) {
  try {
    const cached = orgId ? localStorage.getItem(`territoire-zones-v11:${orgId}`) : null;
    if (!cached) {
      logger.warn('[geocoding] Zones non disponibles en cache — zone non détectée');
      return null;
    }
    const point = turf.point([lng, lat]);
    return zoneDuPoint(JSON.parse(cached), (zone) => turf.booleanPointInPolygon(point, zone));
  } catch (error) {
    logger.error('[geocoding] Erreur detectLeadZone:', error);
    return null;
  }
}

/**
 * Reclasse les leads déjà géocodés d'après les zones en cache (après un changement de périmètre) :
 * n'écrit que les leads dont la zone change, sans toucher à leur commercial ni à leur date de
 * modification. Zones inconnues : rien n'est écrit.
 * @param {Array<{ id: string, lat: number, lng: number, zone: string|null, updatedAt?: string }>} leads
 * @param {string} orgId - organisation (core)
 * @returns {Promise<{ reclasses: number, horsZone: number, echecs: number }|null>} null = zones inconnues
 */
export async function rezonerLeads(leads, orgId) {
  if (!orgId || !localStorage.getItem(`territoire-zones-v11:${orgId}`)) return null;
  const bilan = { reclasses: 0, horsZone: 0, echecs: 0 };
  for (const lead of leads || []) {
    const zone = detectLeadZone(lead.lat, lead.lng, orgId);
    if (zone === ZONE_HORS) bilan.horsZone++;
    if (zone === (lead.zone ?? null)) continue;
    const { error } = await supabase.rpc('update_majordhome_lead', {
      p_lead_id: lead.id,
      p_updates: { zone, ...(lead.updatedAt ? { updated_at: lead.updatedAt } : {}) },
    });
    if (error) {
      logger.error('[geocoding] rezonerLeads :', lead.id, error);
      bilan.echecs++;
    } else {
      bilan.reclasses++;
    }
  }
  return bilan;
}

/**
 * Met à jour les coordonnées + zone d'une lead via RPC
 * (écriture directe sur majordhome.leads impossible — PostgREST n'expose pas ce schéma)
 * @param {string} leadId
 * @param {number} lat
 * @param {number} lng
 * @param {string|null} zone
 */
async function updateLeadCoordinates(leadId, lat, lng, zone) {
  try {
    const { error } = await supabase.rpc('update_majordhome_lead', {
      p_lead_id: leadId,
      p_updates: {
        latitude: lat,
        longitude: lng,
        geocoded_at: new Date().toISOString(),
        zone: zone,
      },
    });

    if (error) throw error;

    return { success: true, error: null };
  } catch (error) {
    logger.error('[geocoding] Erreur updateLeadCoordinates:', error);
    return { success: false, error };
  }
}

// Cache des commerciaux par zone, PAR ORGANISATION (clé `${orgId}:${zone}`) : deux entreprises
// peuvent avoir une zone de même nom, et un compte peut être membre des deux.
const _commercialZoneCache = {};

/**
 * Commercial actif d'une zone, dans l'organisation du lead et elle seule.
 * Sans organisation, ou si plusieurs commerciaux portent la zone : aucun (on n'attribue pas au hasard).
 * @param {string} zone - Clé du centre (réglages de l'organisation)
 * @param {string} orgId - organisation (core) du lead
 * @returns {Promise<{ id: string, full_name: string } | null>}
 */
async function resolveCommercialByZone(zone, orgId) {
  if (!zone || !orgId) return null;
  const cle = `${orgId}:${zone}`;
  if (_commercialZoneCache[cle]) return _commercialZoneCache[cle];

  try {
    const { data, error } = await supabase
      .from('majordhome_commercials')
      .select('id, full_name')
      .eq('org_id', orgId)
      .eq('zone', zone)
      .eq('is_active', true)
      .maybeSingle();

    if (error || !data) {
      logger.warn('[geocoding] Aucun commercial actif (ou plusieurs) pour la zone:', zone);
      return null;
    }

    _commercialZoneCache[cle] = data;
    return data;
  } catch (error) {
    logger.error('[geocoding] Erreur resolveCommercialByZone:', error);
    return null;
  }
}

/**
 * Géocode une lead + détecte zone + assigne commercial
 * Fonction principale appelée en fire-and-forget par LeadModal
 * @param {string} leadId
 * @param {string|null} address
 * @param {string|null} postalCode
 * @param {string|null} city
 * @param {string} [orgId] - organisation (core) du lead : ses zones, pas celles d'une autre
 */
export async function geocodeAndAssignLead(leadId, address, postalCode, city, orgId) {
  // 1. Géocoder
  const coords = await geocodeLeadAddress(address, postalCode, city);
  if (!coords) {
    return;
  }

  // 2. Détecter zone
  const zone = detectLeadZone(coords.lat, coords.lng, orgId);

  // 3. Mettre à jour coordonnées + zone
  await updateLeadCoordinates(leadId, coords.lat, coords.lng, zone);

  // 4. Auto-assigner commercial si zone détectée (depuis table commercials) — jamais hors zone
  if (zone && zone !== ZONE_HORS) {
    const commercial = await resolveCommercialByZone(zone, orgId);

    if (commercial) {
      try {
        // N'assigner que si pas déjà assigné — lecture via vue publique
        const { data: lead } = await supabase
          .from('majordhome_leads_rdv')
          .select('assigned_user_id')
          .eq('id', leadId)
          .eq('org_id', orgId)
          .maybeSingle();

        // Lead introuvable dans cette organisation : on n'écrit rien
        if (!lead) return;

        if (!lead?.assigned_user_id) {
          await supabase.rpc('update_majordhome_lead', {
            p_lead_id: leadId,
            p_updates: { assigned_user_id: commercial.id },
          });

        }
      } catch (error) {
        logger.warn('[geocoding] Erreur auto-assignation:', error);
      }
    }
  }
}

// ============================================================================
// BATCH GÉOCODAGE LEADS
// ============================================================================

/**
 * Géocode un batch de leads (par CP ou adresse complète) + détecte zone + assigne commercial
 * @param {Array<{id: string, address: string|null, postal_code: string|null, city: string|null}>} leads
 * @param {function} onProgress - Callback (processed, total)
 * @returns {{ success: number, failed: number, assigned: number }}
 */
export async function batchGeocodeLeads(leads, onProgress, orgId) {
  const results = { success: 0, failed: 0, assigned: 0 };
  const DELAY_MS = 200; // Rate limit API adresse.data.gouv.fr

  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];

    try {
      // 1. Géocoder
      const coords = await geocodeLeadAddress(
        lead.address || null,
        lead.postal_code || null,
        lead.city || null,
      );

      if (!coords) {
        results.failed++;
        continue;
      }

      // 2. Détecter zone
      const zone = detectLeadZone(coords.lat, coords.lng, orgId);

      // 3. Mettre à jour coordonnées + zone
      const { success } = await updateLeadCoordinates(lead.id, coords.lat, coords.lng, zone);
      if (!success) {
        results.failed++;
        continue;
      }

      results.success++;

      // 4. Auto-assigner commercial si zone détectée (depuis table commercials) — jamais hors zone
      if (zone && zone !== ZONE_HORS) {
        const commercial = await resolveCommercialByZone(zone, orgId);

        if (commercial && !lead.assigned_user_id) {
          try {
            await supabase.rpc('update_majordhome_lead', {
              p_lead_id: lead.id,
              p_updates: { assigned_user_id: commercial.id },
            });

            results.assigned++;
          } catch (err) {
            logger.warn('[geocoding] Batch auto-assign failed:', err);
          }
        }
      }
    } catch (error) {
      logger.error(`[geocoding] Batch lead error for ${lead.id}:`, error);
      results.failed++;
    }

    if (onProgress) {
      onProgress(i + 1, leads.length);
    }

    // Rate limit
    if (i < leads.length - 1) {
      await new Promise(r => setTimeout(r, DELAY_MS));
    }
  }

  return results;
}

// ============================================================================
// EXPORT SERVICE
// ============================================================================

export const geocodingService = {
  geocodeAddress,
  geocodeByPostalCode,
  geocodeLeadAddress,
  geocodeAndAssignLead,
  detectLeadZone,
  updateClientCoordinates,
  batchGeocodeClients,
  batchGeocodeLeads,
  rezonerLeads,
};

export default geocodingService;
