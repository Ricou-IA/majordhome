// Règles pures de geogrid-scan (testées : node --test scripts/geogrid-scan-edge.test.mjs).
// Chaque point est une requête Google facturée : ce qui sort des bornes est refusé avant le premier appel.
import { moduleActif } from '../_shared/modules.js';

/** Côté maximal d'une grille (l'écran propose 5, 7 et 9). */
export const COTE_MAX = 9;
/** Communes maximales d'un scan « communes » (le Tarn entier en compte 314). */
export const COMMUNES_MAX = 400;

/** Le module GeoGrid est-il ouvert pour l'entreprise ? */
export const geogridOuvert = (settings) => moduleActif(settings, 'geogrid');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const entre = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const pointValide = (lat, lng) => entre(lat, -90, 90) && entre(lng, -180, 180);

/**
 * Refus d'une demande de scan, ou `null` si elle est recevable.
 * @param {object} corps  corps de la requête
 * @returns {string|null}
 */
export function refusDuScan(corps) {
  const {
    mode = 'grid', keyword, businessName, centerLat, centerLng, orgId,
    radiusKm = 5, gridSize = 7, searchRadiusM = 1000, points = [],
  } = corps ?? {};
  if (!keyword || !businessName || !orgId) return 'Missing required fields';
  if (!UUID.test(String(orgId))) return 'Invalid orgId';
  // 0, 0 = aucune ville choisie à l'écran.
  if (!centerLat || !centerLng || !pointValide(centerLat, centerLng)) return 'Invalid center';
  if (!entre(searchRadiusM, 1, 50000)) return 'Invalid searchRadiusM';
  if (mode === 'grid') {
    if (!Number.isInteger(gridSize) || !entre(gridSize, 1, COTE_MAX)) return `gridSize must be an integer between 1 and ${COTE_MAX}`;
    if (!entre(radiusKm, 0.1, 100)) return 'Invalid radiusKm';
    return null;
  }
  if (mode !== 'cities') return `Invalid mode: ${mode}`;
  if (!Array.isArray(points) || points.length === 0) return "Cities mode requires non-empty 'points' array";
  if (points.length > COMMUNES_MAX) return `Too many points (max ${COMMUNES_MAX})`;
  if (!points.every((p) => pointValide(p?.lat, p?.lng))) return 'Invalid point';
  return null;
}
