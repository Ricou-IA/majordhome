// Zone tarifaire et lignes d'un contrat en cours de création.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectZoneFromPostalCode, zoneEffective, zoneParDefaut } from '../src/lib/zoneTarifaire.js';
import { calculerLignesTypes, calculateContractTotal, trouverTarif } from '../src/lib/contractPricing.js';

const Z1 = { id: 'z1', code: 'Z1', is_active: true, is_default: false, departments: ['81'], supplement: 0 };
const HZ = { id: 'hz', code: 'HZ', is_active: true, is_default: true, departments: [], supplement: 30 };
const ZONES = [Z1, HZ];
const POELE = { id: 'p', code: 'poele_bois_insert', label: 'Poêle à bois ou Insert' };
const PAC = { id: 'c', code: 'pac_air_air', label: 'PAC Air/Air', has_unit_pricing: true, included_units: 1, unit_label: 'split' };
const TYPES = [POELE, PAC];
const TARIFS = [
  { zone_id: 'z1', equipment_type_id: 'p', price: '90.00' },
  { zone_id: 'hz', equipment_type_id: 'p', price: '95.00' },
  { zone_id: 'z1', equipment_type_id: 'c', price: '100.00', unit_price: '20.00' },
];

test('code postal : zone du département, sinon la zone par défaut, rien sans code postal', () => {
  assert.equal(detectZoneFromPostalCode('81600', ZONES), Z1);
  assert.equal(detectZoneFromPostalCode('75001', ZONES), HZ);
  assert.equal(detectZoneFromPostalCode('', ZONES), null);
  assert.equal(detectZoneFromPostalCode('81600', []), null);
});

test('zone effective : fiche sans adresse ⇒ zone par défaut, jamais aucune zone', () => {
  assert.equal(zoneEffective([null, null], ZONES), HZ);
  assert.equal(zoneEffective([null, Z1], ZONES), Z1);
  assert.equal(zoneEffective([null], [Z1]), null);
  assert.equal(zoneParDefaut([{ ...HZ, is_active: false }]), null);
});

test('contrat sans adresse (CTR-00930) : la ligne porte son nom et son prix, pas son code à 0 €', () => {
  const zone = zoneEffective([detectZoneFromPostalCode('', ZONES)], ZONES);
  const [ligne] = calculerLignesTypes({ items: [{ equipmentTypeId: 'p', equipmentTypeCode: POELE.code, quantity: 1 }], rates: TARIFS, equipmentTypes: TYPES, zone });
  assert.equal(ligne.equipType.label, 'Poêle à bois ou Insert');
  assert.equal(ligne.lineTotal, 125); // 95 + 30 de déplacement
  assert.equal(calculateContractTotal([ligne]).total, 125);
});

test('barème par unité : unités au-delà de celles incluses', () => {
  const [ligne] = calculerLignesTypes({ items: [{ equipmentTypeId: 'c', quantity: 3 }], rates: TARIFS, equipmentTypes: TYPES, zone: Z1 });
  assert.equal(ligne.lineTotal, 140);
});

test('entreprise sans zone : 0 €, mais la ligne garde son nom', () => {
  const [ligne] = calculerLignesTypes({ items: [{ equipmentTypeId: 'p', quantity: 1 }], rates: TARIFS, equipmentTypes: TYPES, zone: null });
  assert.equal(ligne.lineTotal, 0);
  assert.equal(ligne.equipType, POELE);
});

test('tarif : sans zone, jamais le tarif d’une autre zone', () => {
  assert.equal(trouverTarif(TARIFS, null, 'p'), null);
  assert.equal(trouverTarif(TARIFS, 'z1', 'p'), TARIFS[0]);
  assert.equal(trouverTarif([{ zone: { id: 'z1' }, equipment_type: { id: 'p' }, price: 1 }], 'z1', 'p').price, 1);
});
