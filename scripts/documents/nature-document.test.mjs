// node --test scripts/documents/nature-document.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  metiersDuTexte, autoriteDuTitre, referenceDuTitre, natureDeBibliotheque, fusionnerAvecPart, libelleAutorite,
  METIERS_COMBUSTION, PART_BIBLIOTHEQUE,
} from '../../src/lib/documents/natureDocument.js';
import { METIERS } from '../../src/lib/activite/metiers.js';

const CLES = new Set(METIERS.map((m) => m.key));

test('métiers : appareil et combustible lus dans le texte, clés de la taxonomie de l’application', () => {
  const cas = [
    ['Poêle à granulés', ['poele_granules']],
    ['Poêle à bois ou insert', ['poele_bois']],
    ['Poêle hydro', ['poele_bois', 'poele_granules']],
    ['Chaudière bois ou granulés', ['chaudiere_bois']],
    ['Chaudière gaz ou fioul', ['chaudiere_fossile']],
    ['PAC air / eau', ['pac_air_eau']],
    ['Climatisation, PAC air / air', ['climatisation']],
    ['Chauffe-eau thermodynamique', ['chauffe_eau_thermo']],
    ['Les appareils de chauffage divisé à bûches en habitat individuel - Conception et dimensionnement', ['poele_bois']],
    ['Les appareils de chauffage divisé à granulés en habitat individuel - Installation et mise en service', ['poele_granules']],
    ['Le confort des installations de chauffage divisé au bois', ['poele_bois', 'poele_granules']],
    ['NF EN 13240 (septembre 2002) - Poêles à combustible solide - Exigences et méthodes d\'essai', ['poele_bois', 'poele_granules']],
    ['Chaudières à granulés en maison individuelle - Conception et dimensionnement', ['chaudiere_bois']],
    ['Conversion d\'une chaufferie fioul (Guide PROFEEL, février 2022)', ['chaudiere_fossile']],
    ['Poêles à bois, à bûches ou pellets - Entretien-Maintenance', ['poele_bois', 'poele_granules']],
    ['Fiche d\'autocontrôle Poêle bûches classique sur conduit de fumée', ['poele_bois']],
    ['DTA 14.2-17-2269_V7 (novembre 2022) - Poêles étanches à granulés BRISACH DESIGN', ['poele_granules']],
    ['ATec 14.2-20-2285_V2 (mars 2025) - Chaudières étanches à granulés HARGASSNER', ['chaudiere_bois']],
    ['Mise en service d\'un poêle à granulés : quelles étapes ?', ['poele_granules']],
  ];
  for (const [texte, attendu] of cas) {
    const lus = metiersDuTexte(texte);
    assert.deepEqual(lus, attendu, texte);
    for (const m of lus) assert.ok(CLES.has(m), `clé hors taxonomie : ${m}`);
  }
  for (const m of METIERS_COMBUSTION) assert.ok(CLES.has(m));
});

test('métiers : la fumisterie sans appareil nommé vaut pour tous les appareils à combustion, seulement pour un document', () => {
  const titre = 'NF DTU 24.1 P1-1-1 (septembre 2020) - Travaux de bâtiment - Travaux de fumisterie - Installation de systèmes d\'évacuation des produits de combustion';
  assert.deepEqual(metiersDuTexte(titre, { repliCombustion: true }), [...METIERS_COMBUSTION]);
  assert.deepEqual(metiersDuTexte(titre), []);
  assert.deepEqual(metiersDuTexte('Quelle hauteur de débouché en toiture ?'), []);
  assert.deepEqual(metiersDuTexte('Guide d\'application de la réglementation incendie - Habitations', { repliCombustion: true }), []);
});

test('autorité : réglementation et normes, avis techniques, sinon guides', () => {
  assert.equal(autoriteDuTitre('Arrêté du 22 octobre 1969 relatif aux conduits de fumée desservant des logements'), 1);
  assert.equal(autoriteDuTitre('CODE DE LA SANTE PUBLIQUE'), 1);
  assert.equal(autoriteDuTitre('Circulaire du 9 août 1978 modifiée relative à la révision du règlement sanitaire'), 1);
  assert.equal(autoriteDuTitre('NF EN 50292 (avril 2023) - Matériels électriques'), 1);
  assert.equal(autoriteDuTitre('Règles DTU P51-701 (décembre 1975) - Règles et processus de calcul'), 1);
  assert.equal(autoriteDuTitre('DTA 14.2-20-2290_V3 (octobre 2025) - Flexible isolé POLYPERF - HILD'), 3);
  assert.equal(autoriteDuTitre('ATec 14.2-18-2276_V4'), 3);
  assert.equal(autoriteDuTitre('Poêles et inserts à granulés - Maisons individuelles - Conception'), 2);
  assert.equal(autoriteDuTitre('Guide d\'application de la réglementation incendie'), 2);
  assert.equal(libelleAutorite(1), 'réglementation ou norme');
  assert.equal(libelleAutorite(4), 'documentation du fabricant');
  assert.equal(libelleAutorite(null), null);
});

test('référence et édition : deux éditions d’une même norme se comparent, l’amendement n’est pas la référence', () => {
  const a = referenceDuTitre('NF EN 50292 (novembre 2013) - Matériels électriques pour la détection de monoxyde');
  const b = referenceDuTitre('NF EN 50292 (avril 2023) - Matériels électriques pour la détection de monoxyde');
  assert.deepEqual(a, { reference: 'NF EN 50292', edition: 'D2013-11' });
  assert.deepEqual(b, { reference: 'NF EN 50292', edition: 'D2023-04' });
  assert.ok(b.edition > a.edition);
  assert.deepEqual(referenceDuTitre('NF EN 13384-2+A1 (juillet 2019) - Conduits de fumée'), { reference: 'NF EN 13384-2', edition: 'D2019-07' });
  assert.deepEqual(referenceDuTitre('NF DTU 24.1 P1-1-1 (septembre 2020) - Travaux'), { reference: 'NF DTU 24.1 P1-1-1', edition: 'D2020-09' });
  assert.deepEqual(referenceDuTitre('NF P45-500 (juillet 2022) - Installations de gaz'), { reference: 'NF P45-500', edition: 'D2022-07' });
  assert.deepEqual(referenceDuTitre('Règles DTU P51-701 (décembre 1975) - Règles'), { reference: 'RÈGLES DTU P51-701', edition: 'D1975-12' });
  // les parties d'une même norme sont des références distinctes
  assert.notEqual(referenceDuTitre('NF EN 16510-2-1 (décembre 2022) - x').reference, referenceDuTitre('NF EN 16510-2-2 (décembre 2022) - x').reference);
  // avis techniques : la version fait l'édition ; DTA et ATec du même numéro = même avis
  assert.deepEqual(referenceDuTitre('DTA 14.2-14-2036_V8 (septembre 2021) - Poêles JOLLY MEC'), { reference: 'AT 14.2-14-2036', edition: 'V0008' });
  assert.deepEqual(referenceDuTitre('DTA 14.2-14-2036_V10'), { reference: 'AT 14.2-14-2036', edition: 'V0010' });
  assert.ok('V0010' > 'V0008');
  assert.equal(referenceDuTitre('Arrêté du 23 février 2009 pris pour l\'application'), null);
  assert.equal(referenceDuTitre('Les chaufferies au bois - Neuf - Rénovation'), null);
});

test('nature d’un document de bibliothèque', () => {
  assert.deepEqual(natureDeBibliotheque('NF EN 14785 (août 2006) - Appareils de chauffage domestique à convection à granulés de bois'),
    { metiers: ['poele_granules'], autorite: 1, reference: 'NF EN 14785', edition: 'D2006-08' });
  assert.deepEqual(natureDeBibliotheque('Désordres touchant les conduits de fumée (bistrage et souche)'),
    { metiers: [...METIERS_COMBUSTION], autorite: 2, reference: null, edition: null });
});

test('fusion avec part garantie : la bibliothèque a sa part, sans doublon, rangée par score', () => {
  const L = (id, score) => ({ passage_id: id, score });
  const appareil = [L('a1', 0.9), L('a2', 0.8), L('a3', 0.7), L('a4', 0.6), L('a5', 0.5), L('a6', 0.4), L('a7', 0.3), L('a8', 0.2)];
  const biblio = [L('b1', 0.35), L('a1', 0.9), L('b2', 0.25), L('b3', 0.1), L('b4', 0.05)];
  const r = fusionnerAvecPart(appareil, biblio, { nombre: 8 });
  assert.equal(r.length, 8);
  assert.deepEqual(r.map((l) => l.passage_id), ['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'b2', 'b3']);
  assert.equal(PART_BIBLIOTHEQUE, 3);
  // une bibliothèque pauvre laisse la place aux documents de l'appareil, et inversement
  assert.deepEqual(fusionnerAvecPart(appareil, [L('b1', 0.35)], { nombre: 8 }).map((l) => l.passage_id),
    ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'b1', 'a7']);
  assert.deepEqual(fusionnerAvecPart([L('a1', 0.9)], biblio, { nombre: 4 }).map((l) => l.passage_id), ['a1', 'b1', 'b2', 'b3']);
  assert.deepEqual(fusionnerAvecPart([], [], { nombre: 8 }), []);
});

test('l’identifiant de classement en tête d’un titre de bibliothèque est ignoré', async () => {
  const { sansIdentifiantDeTete } = await import('../../src/lib/documents/natureDocument.js');
  assert.equal(sansIdentifiantDeTete('AAU-1 - Arrêté du 22 octobre 1969'), 'Arrêté du 22 octobre 1969');
  assert.equal(sansIdentifiantDeTete('DTA 14.2-14-2036_V10'), 'DTA 14.2-14-2036_V10');
  assert.equal(sansIdentifiantDeTete('Poêle à granulés - Notice'), 'Poêle à granulés - Notice');
  assert.equal(autoriteDuTitre('ANVA-1 - NF EN 50292 (novembre 2013) - Matériels'), 1);
  assert.deepEqual(referenceDuTitre('AFIK-2 - NF EN 50292 (avril 2023) - Matériels'), { reference: 'NF EN 50292', edition: 'D2023-04' });
  assert.equal(autoriteDuTitre('AAAA-1 - DTA 14.2-13-1943_V4 (octobre 2026) - PGI'), 3);
});

test('combustible sans appareil nommé, « appareils de chauffage », cheminée au sens de conduit', () => {
  assert.deepEqual(metiersDuTexte('DTA 14.2-17-2271_V3 (octobre 2024) - TUBEST PELLETS - TUBEST SAS'), ['chaudiere_bois', 'poele_granules']);
  assert.deepEqual(metiersDuTexte('DTA 14.2-25-2318_V2 (avril 2026) - SET-BIOMASS - Jeremias France'), ['chaudiere_bois', 'poele_bois']);
  assert.deepEqual(metiersDuTexte('Schémathèque Appareils de chauffage aux granulés en habitat individuel'), ['poele_granules']);
  assert.deepEqual(metiersDuTexte('Règles DTU P51-701 (décembre 1975) - Règles et processus de calcul des cheminées', { repliCombustion: true }), [...METIERS_COMBUSTION]);
  assert.deepEqual(metiersDuTexte('Cheminées à foyer fermé et inserts'), ['poele_bois', 'poele_granules']);
});
