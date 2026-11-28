// scripts/ia/lisibilite.test.mjs — lisibilité d'un document (src/lib/ia/lisibilite.js)
// node --test scripts/ia/lisibilite.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SEUIL_LISIBLE, SEUIL_DECALAGE, partMotsFrancais, decaler, choisirMethode,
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

// Valeurs mesurées le 2026-11-28 sur l'extrait : lodi10 ≈ 0,36 et datura ≈ 0,39 de mots français après décalage (≥ 0,15) → décalage.
test('choisirMethode : Datura / Lodi 10 → décalage (valeur obtenue sur l’extrait)', () => {
  const lodi = choisirMethode(notices.lodi10);
  const part = partMotsFrancais(decaler(joint('lodi10')));
  assert.ok(part >= SEUIL_DECALAGE);
  assert.equal(lodi.methode, part >= SEUIL_DECALAGE ? 'decalage' : 'lecture_image');
  assert.equal(lodi.methode, 'decalage');
  const dat = choisirMethode(notices.datura);
  assert.ok(dat.qualite.part >= SEUIL_DECALAGE);
  assert.equal(partMotsFrancais(joint('datura')), 0);
  assert.equal(dat.methode, 'decalage');
});

test('choisirMethode : pages vides ou aucune page → lecture_image', () => {
  const r = choisirMethode(['', '  ', '']);
  assert.equal(r.methode, 'lecture_image');
  assert.equal(r.qualite.pagesVides, 3);
  assert.equal(choisirMethode([]).methode, 'lecture_image');
});
