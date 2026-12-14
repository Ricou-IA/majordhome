// scripts/devis-kit.test.mjs — chapitre de devis affiché sous forme de kit (src/lib/devisKit.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { kitDe, libelleKitConduit } from '../src/lib/devisKit.js';

test('kitDe : libellé nettoyé, null si vide ou absent', () => {
  assert.equal(kitDe({ kit_label: '  Kit Conduit  ' }), 'Kit Conduit');
  assert.equal(kitDe({ kit_label: '   ' }), null);
  assert.equal(kitDe({ kit_label: null }), null);
  assert.equal(kitDe({}), null);
  assert.equal(kitDe(null), null);
});

test('libelleKitConduit : gamme la plus fréquente et Ø du métré', () => {
  const lignes = [
    { designation: 'PTR30+ LAQ - ELT DROIT - D 150 - LG 1000' },
    { designation: 'PTR30+ LAQ - COUDE 45 - D 150' },
    { designation: 'FLEXIBLE - CHAPEAU P/GAINE - D 150' },
  ];
  assert.equal(libelleKitConduit(lignes, 150), 'Kit Conduit PTR30+ LAQ / Ø 150');
});

test('libelleKitConduit : sans métré, le Ø vient des désignations', () => {
  const lignes = [
    { designation: 'PLA - ADAPT. N° 6 CHAPEAU 40 X 40 [BOI 30 X 30] - FLEXIBLE D 80 - D 80' },
    { designation: 'FLEXIBLE - POLYLISSE XT 316L 10/100 EME - D 80 ( D EXT 86 ) - COUPE' },
    { designation: 'PLA - ELT DROIT - D 80 - LG 1000' },
  ];
  assert.equal(libelleKitConduit(lignes), 'Kit Conduit PLA / Ø 80');
});

test('libelleKitConduit : ce qui ne se déduit pas est omis', () => {
  assert.equal(libelleKitConduit([]), 'Kit Conduit');
  assert.equal(libelleKitConduit([{ designation: 'Forfait conduit' }]), 'Kit Conduit');
  assert.equal(libelleKitConduit([{ designation: 'Forfait conduit' }], '125'), 'Kit Conduit Ø 125');
});
