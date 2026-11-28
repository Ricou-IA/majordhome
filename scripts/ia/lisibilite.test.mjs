// scripts/ia/lisibilite.test.mjs — lisibilité d'un document (src/lib/ia/lisibilite.js)
// node --test scripts/ia/lisibilite.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SEUIL_LISIBLE, SEUIL_DECALAGE, LONGUEUR_PAGE_VIDE, partMotsFrancais, decaler, choisirMethode,
} from '../../src/lib/ia/lisibilite.js';

const notices = JSON.parse(readFileSync(new URL('./data/pages-notices.json', import.meta.url), 'utf8'));
const joint = (k) => notices[k].join(' ');

test('constantes', () => {
  assert.equal(SEUIL_LISIBLE, 0.08);
  assert.equal(SEUIL_DECALAGE, 0.15);
});

test('partMotsFrancais : Antaya lisible, Datura illisible', () => {
  assert.ok(partMotsFrancais(joint('antaya')) > 0.15);
  assert.ok(partMotsFrancais(joint('astana')) > 0.15);
  assert.equal(partMotsFrancais(joint('datura')), 0);
  assert.equal(partMotsFrancais(''), 0);
});

test('partMotsFrancais compte les lettres accentuées', () => {
  assert.equal(partMotsFrancais('très être où'), 1);
  assert.equal(partMotsFrancais('élément très xyz'), 1 / 3);
});

test('decaler : +31 sur 0x21–0x5F, le reste inchangé', () => {
  assert.equal(decaler('*OUSPEVDUJPO'), 'Introduction');
  assert.equal(decaler('*OUSPEVDUJPO/PVT'), 'Introduction Nous');
  assert.equal(decaler('é à ü\u00a0ab '), 'é à ü\u00a0ab ');
  assert.equal(decaler(' \n\t'), ' \n\t');
});

test('choisirMethode : Antaya → texte', () => {
  const r = choisirMethode(notices.antaya);
  assert.equal(r.methode, 'texte');
  assert.deepEqual(r.pages, notices.antaya);
  assert.equal(r.qualite.pagesVides, 0);
  assert.ok(r.qualite.part > SEUIL_LISIBLE);
});

// Mesure du 2026-11-28 sur l'extrait, page par page (texte brut → décalé) :
// datura 0 → 0,186 / 0,493 / 0,408 : trois pages décalées ; lodi10 0 → 0,089 / 0,507 / 0,404 :
// la page 1 reste sous SEUIL_DECALAGE (page à lire par l'image), les pages 2 et 3 sont décalées.
test('choisirMethode : Datura page par page → décalage', () => {
  const r = choisirMethode(notices.datura);
  assert.equal(r.methode, 'decalage');
  assert.deepEqual(r.pagesALire, []);
  assert.equal(r.qualite.pagesDecalees, 3);
  assert.equal(partMotsFrancais(joint('datura')), 0);
  assert.ok(r.pages.every((p) => p.length > 0));
});

test('choisirMethode : Lodi 10 page par page → page 1 à lire par l’image', () => {
  const r = choisirMethode(notices.lodi10);
  assert.equal(r.methode, 'lecture_image');
  assert.deepEqual(r.pagesALire, [1]);
  assert.equal(r.pages[0], '');
  assert.equal(r.qualite.pagesDecalees, 2);
  assert.equal(r.pages.length, 3);
  assert.ok(partMotsFrancais(r.pages[1]) >= SEUIL_DECALAGE);
});

test('choisirMethode : 1 page lisible + 49 vides → lecture_image, 49 pages à lire', () => {
  const r = choisirMethode([notices.antaya[0], ...Array(49).fill('')]);
  assert.equal(r.methode, 'lecture_image');
  assert.deepEqual(r.pagesALire, Array.from({ length: 49 }, (_, i) => i + 2));
  assert.equal(r.pages[0], notices.antaya[0]);
  assert.equal(r.pages.length, 50);
  assert.equal(r.qualite.pagesVides, 49);
});

test('choisirMethode : 1 lisible + 9 décalées → chaque page garde sa méthode', () => {
  const entree = [notices.antaya[0], ...Array(9).fill(notices.datura[1])];
  const r = choisirMethode(entree);
  assert.equal(r.methode, 'decalage');
  assert.equal(r.pages[0], notices.antaya[0]);
  assert.equal(r.pages[1], decaler(notices.datura[1]));
  assert.equal(r.qualite.pagesDecalees, 9);
  assert.deepEqual(r.pagesALire, []);
});

test('choisirMethode : une page lisible d’un document majoritairement décalé n’est pas décalée', () => {
  const entree = [...Array(9).fill(notices.datura[1]), notices.antaya[0]];
  const r = choisirMethode(entree);
  assert.equal(r.pages[9], notices.antaya[0]);
  assert.notEqual(r.pages[9], decaler(notices.antaya[0]));
});

test('choisirMethode : pages vides ou aucune page → lecture_image', () => {
  const r = choisirMethode(['', '  ', '']);
  assert.equal(r.methode, 'lecture_image');
  assert.equal(r.qualite.pagesVides, 3);
  assert.deepEqual(r.pagesALire, [1, 2, 3]);
  const v = choisirMethode([]);
  assert.equal(v.methode, 'lecture_image');
  assert.deepEqual(v.pages, []);
  assert.deepEqual(v.pagesALire, []);
});

test('LONGUEUR_PAGE_VIDE : une page plus courte est vide', () => {
  assert.equal(LONGUEUR_PAGE_VIDE, 20);
  assert.deepEqual(choisirMethode(['x'.repeat(LONGUEUR_PAGE_VIDE - 1)]).pagesALire, [1]);
});
