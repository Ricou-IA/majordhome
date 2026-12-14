// Boisseau hors des six sections standard (src/lib/fumisterie/boisseau.js) — Eric 2026-12-14 : « je ne trouve pas
// la fermeture d'un boisseau 70/70 ». Le relevé propose « Autre (sur mesure) » et ses deux cotes ; les adaptateurs
// PLA sortent dans leur référence sur mesure du tarif réel, les pièces sans référence sur mesure sortent à chiffrer.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { chargerTarif, calculerSurTarif, lireData } from './lib/tarifReel.mjs';
import { avecBoisseauSurMesure, cotesBoisseau, BOISSEAU_SUR_MESURE } from '../../src/lib/fumisterie/boisseau.js';
import { gabaritPourConfiguration, validerReleve } from '../../src/lib/fumisterie/index.js';
import { alertePassageBoisseau } from '../../src/lib/fumisterie/controles.js';
import { releveSaisi } from '../../src/lib/fumisterie/planModel.js';

let TARIF;
before(async () => { TARIF = await chargerTarif(); });
const G4K = lireData('gabarit-g4k.json');
const param = (g, cle) => g.troncons.flatMap((t) => t.parametres).find((p) => p.cle === cle);
const KIT = { diametre: 80, finition: 'noir', hBuse: 0.9, entree: 'plafond', hsp1: 2.4, hConduit: 6 };
const SUR_MESURE = { ...KIT, boisseau: BOISSEAU_SUR_MESURE, boisseauA: 70, boisseauB: 70 };

test('gabarit : « Autre (sur mesure) » et ses deux cotes ajoutés une seule fois, le gabarit reçu reste intact', () => {
  const g = avecBoisseauSurMesure(G4K);
  assert.deepEqual(param(g, 'boisseau').choix, [1, 2, 3, 4, 5, 6, 'sur_mesure']);
  assert.equal(param(g, 'boisseau').libelles.sur_mesure, 'Autre (sur mesure)');
  assert.deepEqual(param(g, 'boisseauA').si, { boisseau: 'sur_mesure' });
  assert.equal(avecBoisseauSurMesure(g), g);
  assert.deepEqual(param(G4K, 'boisseau').choix, [1, 2, 3, 4, 5, 6]);
  assert.equal(param(gabaritPourConfiguration(G4K, {}), 'boisseauB').unite, 'cm');
  const g1 = lireData('gabarit-g1.json');
  assert.equal(avecBoisseauSurMesure(g1), g1);
});

test('validation : les cotes ne sont exigées qu\'en sur mesure, même avec le gabarit brut de la base', () => {
  assert.equal(validerReleve(G4K, { ...KIT, boisseau: 3 }).ok, true);
  assert.equal(validerReleve(G4K, SUR_MESURE).ok, true);
  const sans = validerReleve(G4K, { ...SUR_MESURE, boisseauB: null });
  assert.equal(sans.ok, false);
  assert.match(sans.erreurs.join(' '), /côté b \(non renseigné\)/);
  assert.equal(validerReleve(G4K, { ...SUR_MESURE, boisseauA: 5 }).ok, false);
});

test('cotes et passage du tube : la plus petite cote saisie décide', () => {
  assert.deepEqual(cotesBoisseau(SUR_MESURE), [70, 70]);
  assert.deepEqual(cotesBoisseau({ boisseau: 4 }), [20, 40]);
  assert.equal(cotesBoisseau({ boisseau: BOISSEAU_SUR_MESURE, boisseauA: 70 }), null);
  assert.equal(alertePassageBoisseau({ ...SUR_MESURE, diametre: 200 }), null);
  assert.match(alertePassageBoisseau({ diametre: 150, boisseau: BOISSEAU_SUR_MESURE, boisseauA: 15, boisseauB: 70 }).message, /dans un boisseau de 15 × 70 cm/);
});

test('CFG-30 kit rénovation PLA Ø80, boisseau 70 × 70 : adaptateurs n°6 / n°7 dans leur référence sur mesure', () => {
  const r = calculerSurTarif(TARIF, 'CFG-30', 'G4K', SUR_MESURE);
  const adapt = r.lignes.filter((l) => /^2PLAADA/.test(l.reference || ''));
  assert.deepEqual(adapt.map((l) => l.reference), ['2PLAADA680XXXX', '2PLAADA780XXXX']);
  for (const l of adapt) { assert.equal(l.sous_libelle, 'Sur mesure : boisseau de 70 × 70 cm'); assert.equal(l.prix_vente_ht, 109); assert.equal(l.prix_achat_ht, 57.77); }
  // Désignation remise au client : la section saisie, plus aucun « XX » du tarif.
  assert.deepEqual(adapt.map((l) => l.libelle), ['PLA - ADAPT. N° 6 CHAPEAU BOISSEAU 70 x 70 - D 80', 'PLA - ADAPT. N° 7 BOISSEAU 70 x 70 - D 80']);
  assert.equal(r.totaux.lignes_a_chiffrer, 0);
  assert.ok(r.alertes.some((a) => a.code === 'boisseau_sur_mesure' && /70 × 70 cm/.test(a.message)));
  // Les autres pièces ne changent pas avec la section.
  const std = calculerSurTarif(TARIF, 'CFG-30', 'G4K', { ...KIT, boisseau: 1 });
  assert.deepEqual(r.lignes.slice(2).map((l) => l.reference), std.lignes.slice(2).map((l) => l.reference));
  assert.ok(!std.alertes.some((a) => a.code === 'boisseau_sur_mesure'));
});

test('CFG-37 POLYPERF, boisseau sur mesure : plaque ventilée et kit de couronnement à chiffrer, jamais une section approchante', () => {
  const r = calculerSurTarif(TARIF, 'CFG-37', 'G4P', { diametre: 150, finition: 'noir', hBuse: 1.05, bas: 'plafond', hsp1: 2.5, raccord: 'emaille_12', hConduit: 6.2, boisseau: BOISSEAU_SUR_MESURE, boisseauA: 60, boisseauB: 80, chapeau: 'standard' });
  const aChiffrer = r.lignes.filter((l) => l.prix_vente_ht == null);
  assert.deepEqual(aChiffrer.map((l) => l.composant_code).sort(), ['kit_couronnement', 'plaque_ventilee']);
  for (const l of aChiffrer) assert.equal(l.sous_libelle, 'Sur mesure : boisseau de 60 × 80 cm');
  assert.ok(!r.lignes.some((l) => /^2(DIVKCIRN|FLEPHV)/.test(l.reference || '')));
  assert.ok(r.alertes.some((a) => a.code === 'article_manquant' && /boisseau sur mesure de 60 × 80 cm/.test(a.message)));
});

test('plan et récapitulatif : la section sur mesure se lit en clair, avec le gabarit brut de la base', () => {
  const lignes = releveSaisi(G4K, SUR_MESURE, 'G4K');
  const val = (lib) => lignes.find((l) => l.libelle === lib)?.valeur;
  assert.equal(val('Section intérieure du boisseau (cm)'), 'Autre (sur mesure)');
  assert.equal(val('Boisseau sur mesure : côté a'), '70,00 cm');
  assert.equal(releveSaisi(G4K, { ...KIT, boisseau: 3 }, 'G4K').some((l) => /sur mesure/.test(l.libelle)), false);
});
