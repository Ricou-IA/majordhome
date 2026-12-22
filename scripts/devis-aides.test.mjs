// scripts/devis-aides.test.mjs
// La prime CEE dans un devis (src/lib/devisAides.js) : une ligne négative à 0 % de TVA, dans un chapitre « Aides ».
// Run : node --test scripts/devis-aides.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  construireLigneAide, estLigneAide, poserLigneAide, retirerLignesAide, changerMontantAide, appliquerTva, coutTravauxTtc,
} from '../src/lib/devisAides.js';
import { tvaDesLignes, typeChapitreDeduit } from '../src/lib/devisConfig.js';
import { reclasserDansSections } from '../src/lib/devisOrdre.js';
import { lignesSansArticle } from '../src/lib/catalogue/natures.js';
import { computeQuoteTotals } from '../src/lib/devisCalculs.js';

const titre = (designation) => ({ line_type: 'section_title', designation });
const pac = { line_type: 'product', designation: 'PAC', quantity: 1, unit_price_ht: 10000, tva_rate: 5.5 };
const texte = 'Prime de [Montant] au titre de la fiche [Fiche], barème du [Date].';
const prime = construireLigneAide({ montant: 3545, fiche: 'BAR-TH-171', date: '2026-12-11', texte });

test('ligne de prime : négative, sans TVA, texte rempli', () => {
  assert.equal(prime.designation, 'Prime CEE, fiche BAR-TH-171');
  assert.equal(prime.reference, 'BAR-TH-171');
  assert.equal(prime.line_type, 'product');
  assert.equal(prime.is_freeform, true);
  assert.equal(prime.quantity, 1);
  assert.equal(prime.unit_price_ht, -3545);
  assert.equal(prime.tva_rate, 0);
  assert.equal(prime.description, 'Prime de 3 545,00 € au titre de la fiche BAR-TH-171, barème du 11/12/2026.');
  assert.equal(construireLigneAide({ montant: 200, fiche: 'BAR-TH-112', date: null, texte: '' }).description, '');
});
test('reconnaissance : ni article, ni remise commerciale négative, ni titre', () => {
  assert.equal(estLigneAide(prime), true);
  assert.equal(estLigneAide(pac), false);
  assert.equal(estLigneAide({ ...pac, unit_price_ht: -100 }), false);
  assert.equal(estLigneAide({ ...pac, reference: 'BAR-TH-171' }), false);
  assert.equal(estLigneAide(titre('BAR-TH-171')), false);
});
test('poser : chapitre Aides en fin de devis, puis remplacement sans doublon', () => {
  const un = poserLigneAide([titre('Équipement'), pac], prime);
  assert.deepEqual(un.map((l) => l.designation), ['Équipement', 'PAC', 'Aides', 'Prime CEE, fiche BAR-TH-171']);
  const autre = construireLigneAide({ montant: 500, fiche: 'BAR-TH-172', date: null, texte: '' });
  const deux = poserLigneAide(un, autre);
  assert.equal(deux.length, 4);
  assert.equal(deux[3].unit_price_ht, -500);
});
test('devis type : la prime et son chapitre vide sont retirés, un chapitre Aides garni reste', () => {
  assert.deepEqual(retirerLignesAide(poserLigneAide([titre('Équipement'), pac], prime)).map((l) => l.designation), ['Équipement', 'PAC']);
  assert.equal(retirerLignesAide([titre('Aides'), pac, prime]).length, 2);
});
test('montant corrigé : le texte suit, le signe reste négatif, une saisie vide ne change rien', () => {
  const l = changerMontantAide(prime, '3400,50');
  assert.equal(l.unit_price_ht, -3400.5);
  assert.match(l.description, /^Prime de 3 400,50 € au titre/);
  assert.equal(changerMontantAide(prime, '-100').unit_price_ht, -100);
  assert.equal(changerMontantAide(prime, ''), prime);
  assert.equal(changerMontantAide(prime, '0'), prime);
});
test('TVA du devis : la prime reste à 0 % et ne compte pas dans le taux majoritaire', () => {
  assert.deepEqual(appliquerTva([titre('A'), pac, prime], 10).map((l) => l.tva_rate), [undefined, 10, 0]);
  assert.equal(tvaDesLignes([prime]), null);
  assert.equal(tvaDesLignes([prime, pac]), 5.5);
});
test('coût des travaux : hors prime, après remise globale', () => {
  assert.equal(coutTravauxTtc([titre('A'), pac, prime], 0), 10550);
  assert.equal(coutTravauxTtc([titre('A'), pac, prime], 10), 9495);
});
test('la prime n’est pas un article à créer et reste dans son chapitre au changement de famille', () => {
  assert.deepEqual(lignesSansArticle([prime]), []);
  const suite = reclasserDansSections(poserLigneAide([titre('Équipement'), pac], prime), [titre('Poêle')],
    { typeAvant: typeChapitreDeduit, typeApres: typeChapitreDeduit });
  assert.deepEqual(suite.map((l) => l.designation), ['Poêle', 'PAC', 'Aides', 'Prime CEE, fiche BAR-TH-171']);
  assert.equal(typeChapitreDeduit('Aides'), 'libre');
});

test('la prime glissée dans un autre chapitre : ce chapitre garde son titre quand on la retire', () => {
  assert.deepEqual(retirerLignesAide([titre('Équipement'), prime]).map((l) => l.designation), ['Équipement']);
});
test('poser : un chapitre Aides déjà garni reçoit la prime, sans second chapitre', () => {
  const l = poserLigneAide([titre('Aides'), pac, titre('Pose')], prime);
  assert.deepEqual(l.map((x) => x.designation), ['Aides', 'PAC', 'Prime CEE, fiche BAR-TH-171', 'Pose']);
});
test('prime supérieure au total HT des travaux : la TVA des travaux reste comptée', () => {
  const ls = [{ ...pac, unit_price_ht: 9000 }, { ...prime, unit_price_ht: -9200 }];
  const t = computeQuoteTotals(ls, 0);
  assert.equal(t.total_tva, 495);
  assert.equal(t.total_ttc, 295);
  assert.equal(computeQuoteTotals([{ ...pac, unit_price_ht: 9000 }, { ...prime, unit_price_ht: -9000 }], 0).total_ttc, 495);
  assert.equal(computeQuoteTotals(ls, 10).total_tva, 445.5);
});
test('montant corrigé : un autre montant du texte qui finit pareil n’est pas touché', () => {
  const l = { ...prime, unit_price_ht: -500, description: 'Prime de 500,00 €, plafond 1 500,00 €.' };
  assert.equal(changerMontantAide(l, '600').description, 'Prime de 600,00 €, plafond 1 500,00 €.');
});
test('montant corrigé : un montant collé avec son symbole est lu', () => {
  assert.equal(changerMontantAide(prime, '3 400,50 €').unit_price_ht, -3400.5);
});

test('montant corrigé avec un point de milliers', () => {
  assert.equal(changerMontantAide(prime, '3.400').unit_price_ht, -3400);
  assert.equal(changerMontantAide(prime, '3.400,50').unit_price_ht, -3400.5);
  assert.equal(changerMontantAide(prime, '3400.5').unit_price_ht, -3400.5);
});
test('recalcul : la prime est remplacée à sa place, le rang des chapitres suivants ne bouge pas', () => {
  const avant = [titre('Équipement'), pac, titre('Aides'), prime, titre('Options')];
  const autre = construireLigneAide({ montant: 500, fiche: 'BAR-TH-172', date: null, texte: '' });
  const apres = poserLigneAide(avant, autre);
  assert.deepEqual(apres.map((l) => l.designation), ['Équipement', 'PAC', 'Aides', 'Prime CEE, fiche BAR-TH-172', 'Options']);
  assert.equal(poserLigneAide([...avant, prime], autre).filter(estLigneAide).length, 1, 'une seule prime');
});
