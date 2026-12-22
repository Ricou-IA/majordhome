// scripts/catalogue/mapping.test.mjs
// Correspondance « catégorie du site → catégorie Arpet » (src/lib/catalogue/mapping.js).
// Run : node --test scripts/catalogue/mapping.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorieArpet, DEFAUTS_MAPPING, CLE_SANS_CATEGORIE, CIBLES } from '../../src/lib/catalogue/mapping.js';

test('cibles et clé « sans catégorie »', () => {
  assert.deepEqual([...CIBLES], ['batterie', 'photovoltaique', 'borne_recharge', 'exclure']);
  assert.equal(CLE_SANS_CATEGORIE, '(sans categorie)');
});

test('SuiteCommerce par défaut : Battery Storage → batterie, E-Mobility → borne_recharge, le reste → photovoltaique', () => {
  const d = DEFAUTS_MAPPING.suitecommerce;
  assert.equal(categorieArpet(['Battery Storage'], {}, d), 'batterie');
  assert.equal(categorieArpet(['E-Mobility'], {}, d), 'borne_recharge');
  for (const c of ['PV', 'Inverters', 'Inverter Accessories', 'Mounting Systems', 'Electrical', 'Diverse']) {
    assert.equal(categorieArpet([c], {}, d), 'photovoltaique', c);
  }
  assert.equal(categorieArpet([], {}, d), 'photovoltaique', 'sans catégorie ⇒ photovoltaique par défaut');
});

test('WooCommerce par défaut : slugs stockage → batterie, borne-de-recharge → borne_recharge, racines solaires → photovoltaique', () => {
  const d = DEFAUTS_MAPPING.woocommerce;
  for (const s of ['systeme-de-stockage', 'batteries-ac', 'batteries-dc', 'accessoires-systeme-de-stockage', 'kits-de-stockage', 'kit-batterie']) {
    assert.equal(categorieArpet([s], {}, d), 'batterie', s);
  }
  assert.equal(categorieArpet(['borne-de-recharge', 'accessoires'], {}, d), 'borne_recharge');
  for (const s of ['panneaux-solaires', 'onduleurs-micro-onduleurs', 'onduleur-central', 'systemes-de-fixation', 'coffrets-de-protection', 'accessoires', 'site-isole-ess', 'destockage', 'non-classe']) {
    assert.equal(categorieArpet([s], {}, d), 'photovoltaique', s);
  }
  assert.equal(categorieArpet([], {}, d), 'photovoltaique');
});

test('précédence : exclure > batterie > borne_recharge > photovoltaique quand un article porte plusieurs catégories', () => {
  const d = DEFAUTS_MAPPING.woocommerce;
  assert.equal(categorieArpet(['batteries-dc', 'destockage'], {}, d), 'batterie');
  assert.equal(categorieArpet(['batteries-dc', 'destockage'], { destockage: 'exclure' }, d), null);
  assert.equal(categorieArpet(['monitoring', 'site-isole-ess'], {}, d), 'photovoltaique');
  assert.equal(categorieArpet(['borne-de-recharge', 'batteries-dc'], {}, d), 'batterie');
});

test('surcharge du mapping : exclure une catégorie du site, reclasser une autre', () => {
  const d = DEFAUTS_MAPPING.suitecommerce;
  assert.equal(categorieArpet(['E-Mobility'], { 'E-Mobility': 'exclure' }, d), null);
  assert.equal(categorieArpet(['Electrical'], { Electrical: 'batterie' }, d), 'batterie');
  assert.equal(categorieArpet([], { '(sans categorie)': 'exclure' }, d), null);
  assert.equal(categorieArpet(['Inconnue'], { Inconnue: 'nimportequoi' }, d), 'photovoltaique', 'cible invalide ⇒ défaut');
});
