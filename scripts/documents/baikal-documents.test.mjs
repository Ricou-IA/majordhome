// scripts/documents/baikal-documents.test.mjs — actions d'administration de la bibliothèque dans l'edge baikal-admin
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS_DOCUMENTS, gesteDe, lireDemande, reponseErreur } from '../../supabase/functions/baikal-admin/documents.js';

const ID = '11111111-1111-4111-8111-111111111111';

test('les quatre actions sont publiées', () => {
  assert.deepEqual([...ACTIONS_DOCUMENTS], ['documents', 'document-preparer', 'document-relancer', 'document-retirer-partage']);
  assert.equal(gesteDe('document-preparer'), 'preparer');
  assert.equal(gesteDe('document-relancer'), 'relancer');
  assert.equal(gesteDe('document-retirer-partage'), 'retirer_partage');
  assert.equal(gesteDe('documents'), null);
  assert.equal(gesteDe('document-supprimer'), null);
  assert.equal(gesteDe(undefined), null);
});

test('demande : identifiant en uuid, auteur borné à 200 caractères', () => {
  assert.equal(lireDemande({ document_id: 'abc' }).ok, false);
  assert.equal(lireDemande({}).ok, false);
  assert.equal(lireDemande(null).ok, false);
  assert.equal(lireDemande({ document_id: 12 }).ok, false);
  const d = lireDemande({ document_id: ID, auteur: 'x'.repeat(500) });
  assert.equal(d.ok, true);
  assert.equal(d.documentId, ID);
  assert.equal(d.auteur.length, 200);
  assert.equal(lireDemande({ document_id: ID }).auteur, null);
  assert.equal(lireDemande({ document_id: ID, auteur: '   ' }).auteur, null);
  assert.equal(lireDemande({ document_id: ID, auteur: 42 }).auteur, null);
  assert.equal(lireDemande({ document_id: ID.toUpperCase() }).ok, true);
});

test('refus de la base traduits en réponses', () => {
  assert.deepEqual(reponseErreur({ code: 'P0002', message: 'document_introuvable' }), { statut: 404, corps: { error: 'document_introuvable' } });
  assert.deepEqual(reponseErreur({ code: 'P0001', message: 'document_releve' }), { statut: 409, corps: { error: 'document_releve' } });
  assert.deepEqual(reponseErreur({ code: 'P0001', message: 'deja_pret' }), { statut: 409, corps: { error: 'deja_pret' } });
  for (const code of ['en_echec', 'pas_en_echec', 'retrait_incomplet']) {
    assert.deepEqual(reponseErreur({ code: 'P0001', message: code }), { statut: 409, corps: { error: code } });
  }
  assert.deepEqual(reponseErreur({ code: '22023', message: 'geste_inconnu' }), { statut: 400, corps: { error: 'invalid_body' } });
});

test('une erreur inconnue ne laisse rien fuir', () => {
  assert.equal(reponseErreur({ code: 'XX000', message: 'secret interne' }).statut, 500);
  assert.equal(reponseErreur({ code: 'XX000', message: 'secret interne' }).corps.error, 'ecriture_impossible');
  // un P0001 dont le message n'est pas un code connu n'est pas recopié
  assert.deepEqual(reponseErreur({ code: 'P0001', message: 'relation "x" does not exist' }), { statut: 500, corps: { error: 'ecriture_impossible' } });
  assert.deepEqual(reponseErreur(null), { statut: 500, corps: { error: 'ecriture_impossible' } });
});
