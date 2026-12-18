// scripts/documents/question-ecran.test.mjs — règles de l'écran « Demander à la documentation » (module pur).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  creerVerrou, etatBarre, phraseCouverture, libelleSource, provenances, documentsEnPreparation, messageErreurQuestion,
  modelePourQuestion, CHOIX_GENRE, genreAEnvoyer,
} from '../../src/lib/documents/questionEcran.js';

test('genreAEnvoyer : le choix part seulement sur une question générale, « tout » jamais', () => {
  assert.deepEqual(CHOIX_GENRE.map((c) => genreAEnvoyer({ choix: c.value })), [null, 'regles', 'notices']);
  assert.equal(genreAEnvoyer({ choix: 'regles', clientId: 'c' }), null);
  assert.equal(genreAEnvoyer({ choix: 'regles', equipmentModelId: 'm' }), null);
});

test('verrou : un seul envoi à la fois', () => {
  const v = creerVerrou();
  assert.equal(v.prendre(), true); assert.equal(v.prendre(), false);
  v.rendre(); assert.equal(v.prendre(), true);
});

test('verrou : deux barres ne se bloquent pas l\'une l\'autre', () => {
  const a = creerVerrou(); const b = creerVerrou();
  assert.equal(a.prendre(), true); assert.equal(b.prendre(), true);
});

test('etatBarre', () => {
  assert.deepEqual(etatBarre({ moduleOuvert: false, droit: true, enCours: false, question: 'x' }), { visible: false, peutEnvoyer: false });
  assert.deepEqual(etatBarre({ moduleOuvert: true, droit: false, enCours: false, question: 'x' }), { visible: false, peutEnvoyer: false });
  assert.deepEqual(etatBarre({ moduleOuvert: true, droit: true, enCours: false, question: 'x' }), { visible: true, peutEnvoyer: true });
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: true, question: 'x' }).peutEnvoyer, false);
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: false, question: '   ' }).peutEnvoyer, false);
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: false, question: 'a'.repeat(501) }).peutEnvoyer, false);
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: false, question: 'a'.repeat(500) }).peutEnvoyer, true);
  assert.equal(etatBarre({ moduleOuvert: true, droit: true, enCours: false, question: undefined }).peutEnvoyer, false);
});

test('phraseCouverture', () => {
  assert.equal(phraseCouverture(undefined), '');
  assert.equal(phraseCouverture([]), 'Ce client n’a aucun appareil enregistré : la réponse ne s’appuiera que sur sa fiche.');
  assert.equal(phraseCouverture([{ documents: 2, prets: 2 }, { documents: 0, prets: 0 }, { documents: 1, prets: 0 }]), 'Documentation : 1 appareil sur 3. 1 document en préparation.');
  assert.equal(phraseCouverture([{ documents: 0, prets: 0 }]), 'Aucune documentation pour les appareils de ce client : la réponse ne s’appuiera que sur sa fiche.');
  assert.equal(phraseCouverture([{ documents: 3, prets: 3 }, { documents: 2, prets: 1 }]), 'Documentation : 2 appareils sur 2. 1 document en préparation.');
  assert.equal(phraseCouverture([{ documents: 3, prets: 0 }]), 'Documentation : 0 appareil sur 1. 3 documents en préparation.');
  assert.equal(phraseCouverture([{ documents: 1, prets: 1 }]), 'Documentation : 1 appareil sur 1.');
});

test('documentsEnPreparation', () => {
  assert.equal(documentsEnPreparation(undefined), 0);
  assert.equal(documentsEnPreparation([{ documents: 2, prets: 2 }, { documents: 3, prets: 1 }, { documents: 0, prets: 4 }]), 2);
});

test('libelleSource', () => {
  assert.equal(libelleSource({ titre: 'Notice', appareils: ['INVICTA Lodi 10'], pages: 'p. 12' }), 'Notice · INVICTA Lodi 10 · p. 12');
  assert.equal(libelleSource({ titre: 'Notice.pdf', appareils: [], pages: '' }), 'Notice.pdf');
  assert.equal(libelleSource({ titre: '', appareils: ['A', 'B'], pages: 'p. 3-4' }), 'Document · A, B · p. 3-4');
  assert.equal(libelleSource(null), 'Document');
});

test('provenances', () => {
  assert.deepEqual(provenances({ rien_trouve: true, sources: [] }), ['rien']);
  assert.deepEqual(provenances({ rien_trouve: false, sources: [{}], d_apres_la_fiche: true }), ['documentation', 'fiche']);
  assert.deepEqual(provenances({ rien_trouve: false, sources: [], sans_source: true }), ['sans_source']);
  assert.deepEqual(provenances({ rien_trouve: false, sources: [], d_apres_la_fiche: true, sans_source: false }), ['fiche']);
  assert.deepEqual(provenances({ rien_trouve: false, sources: [{}] }), ['documentation']);
  assert.deepEqual(provenances(null), ['rien']);
});

test('messageErreurQuestion : la phrase du code, sinon une phrase générique', () => {
  assert.equal(messageErreurQuestion({ code: 'credits_epuises' }), 'Les crédits IA du mois sont épuisés.');
  assert.equal(messageErreurQuestion({ code: 'service_injoignable' }), 'Le service est injoignable pour le moment. Réessayez.');
  assert.equal(messageErreurQuestion({ code: 'code_jamais_vu' }), 'La demande n’a pas abouti. Réessayez.');
  assert.equal(messageErreurQuestion(new Error('boum')), 'La demande n’a pas abouti. Réessayez.');
});

test('modelePourQuestion : seulement une ligne de modèle qui a une fiche de modèle', () => {
  const id = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
  assert.deepEqual(modelePourQuestion({ marque: 'INVICTA' }, { cle: id, nom: 'Lodi 10', genre: 'modele' }), { id, libelle: 'INVICTA Lodi 10' });
  assert.equal(modelePourQuestion({ marque: 'INVICTA' }, { cle: 'texte:invicta|lodi', nom: 'Lodi', genre: 'modele' }), null);
  assert.equal(modelePourQuestion({ marque: 'INVICTA' }, { cle: '@marque', nom: 'Toute la marque', genre: 'marque' }), null);
  assert.equal(modelePourQuestion({ marque: 'INVICTA' }, { cle: id, nom: 'Autres modèles', genre: 'autres' }), null);
  assert.equal(modelePourQuestion(null, null), null);
  assert.deepEqual(modelePourQuestion({ marque: '' }, { cle: id, nom: 'Lodi 10', genre: 'modele' }), { id, libelle: 'Lodi 10' });
});
