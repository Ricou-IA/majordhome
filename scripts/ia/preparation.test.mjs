// node --test scripts/ia/preparation.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prochaineEtape, PREPARER_APPELS_MAX, ATTENTE_OCCUPE_MS } from '../../src/lib/ia/preparation.js';

test('bornes', () => {
  assert.equal(PREPARER_APPELS_MAX, 40);
  assert.equal(ATTENTE_OCCUPE_MS, 5000);
});

test('document terminé : suivant', () => {
  assert.equal(prochaineEtape({ statut: 'pret', pages_faites: 12 }, 8), 'suivant');
  assert.equal(prochaineEtape({ statut: 'echec', pages_faites: 0 }, null), 'suivant');
});

test('progrès : continuer ; sans progrès ou occupé : attendre', () => {
  assert.equal(prochaineEtape({ statut: 'en_cours', pages_faites: 4 }, null), 'continuer');
  assert.equal(prochaineEtape({ statut: 'en_cours', pages_faites: 8 }, 4), 'continuer');
  assert.equal(prochaineEtape({ statut: 'en_cours', pages_faites: 4 }, 4), 'attendre');
  assert.equal(prochaineEtape({ statut: 'en_cours', pages_faites: null }, 4), 'attendre');
  assert.equal(prochaineEtape({ statut: 'occupe' }, 4), 'attendre');
  assert.equal(prochaineEtape(null, null), 'attendre');
});

test('borne atteinte : limite (jamais d attente), sauf document terminé', () => {
  assert.equal(prochaineEtape({ statut: 'en_cours', pages_faites: null }, 4, 0), 'limite');
  assert.equal(prochaineEtape({ statut: 'en_cours', pages_faites: 8 }, 4, 0), 'limite');
  assert.equal(prochaineEtape({ statut: 'pret', pages_faites: 8 }, 4, 0), 'suivant');
  assert.equal(prochaineEtape({ statut: 'en_cours', pages_faites: null }, 4, 1), 'attendre');
});
