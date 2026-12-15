// src/lib/zoneTarifaire.js
// ============================================================================
// Zone tarifaire d'une adresse : règles PURES (aucun import React / Supabase),
// testées par scripts/zone-tarifaire.test.mjs. Le temps de trajet (Mapbox) est
// dans zoneDetection.js ; ici, le repli par département et la zone par défaut.
// ============================================================================

/** Zone par défaut de l'entreprise (« Hors Zone » chez Mayer), ou null si elle n'en a pas. */
export function zoneParDefaut(zones) {
  return (zones || []).find((z) => z.is_default && z.is_active) || null;
}

/** Zone du département d'un code postal, à défaut la zone par défaut. Null sans code postal. */
export function detectZoneFromPostalCode(postalCode, zones) {
  if (!postalCode || !zones?.length) return null;
  const dept = postalCode.substring(0, 2);
  return zones.find((z) => z.departments?.includes(dept) && z.is_active) || zoneParDefaut(zones);
}

/**
 * Zone qui chiffre un contrat : la première connue des candidates, dans l'ordre donné, sinon la
 * zone par défaut. Une fiche SANS adresse se chiffre donc sur la zone par défaut : sans zone, le
 * contrat se créait à 0 € et sans équipement (CTR-00930, 2026-12-14).
 */
export function zoneEffective(candidates, zones) {
  return (candidates || []).find(Boolean) || zoneParDefaut(zones);
}
