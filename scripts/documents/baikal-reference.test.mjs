// scripts/documents/baikal-reference.test.mjs — actions de validation de la référence dans l'edge baikal-admin
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS_REFERENCE, lireListe, lireAgir, lireCharger, reponseErreurReference } from '../../supabase/functions/baikal-admin/reference.js';

const ID = '11111111-1111-4111-8111-111111111111';

test('les actions de la référence sont publiées, santé comprise', () => {
  assert.deepEqual([...ACTIONS_REFERENCE], ['reference-a-valider', 'reference-agir', 'reference-charger', 'documents-sante']);
  assert.ok(ACTIONS_REFERENCE.includes('documents-sante'));
});

test('lireCharger accepte guides_carte', () => {
  assert.equal(lireCharger({ lot: { guides_carte: [{ empreinte: 'etag:x', electronique: 'micronova' }] } }).ok, true);
});

test('lireCharger refuse un guide sans empreinte ou sans carte', () => {
  for (const g of [{ electronique: 'micronova' }, { empreinte: 'etag:x' }, { empreinte: ' ', electronique: 'm' }, 'x', null]) {
    const r = lireCharger({ lot: { guides_carte: [g] } });
    assert.equal(r.ok, false);
    assert.equal(r.detail, 'lot.guides_carte : empreinte et electronique obligatoires');
  }
});

test('document_inconnu (P0002) → 400, avant le 404 générique', () => {
  assert.deepEqual(reponseErreurReference({ code: 'P0002', message: 'document_inconnu' }), { statut: 400, corps: { error: 'document_inconnu' } });
});

test('liste : limite 1..500 (100 par défaut), curseur uuid', () => {
  assert.deepEqual(lireListe({}), { ok: true, limite: 100, apres: null });
  assert.deepEqual(lireListe(null), { ok: true, limite: 100, apres: null });
  assert.deepEqual(lireListe({ limite: 500, apres: ID }), { ok: true, limite: 500, apres: ID });
  for (const limite of [0, 501, 1.5, '10', -1]) assert.equal(lireListe({ limite }).ok, false, String(limite));
  assert.equal(lireListe({ apres: 'abc' }).ok, false);
  assert.equal(lireListe({ apres: 7 }).ok, false);
});

test('geste : connu, id uuid, correction objet ou null, auteur borné', () => {
  for (const geste of ['accepter', 'rejeter', 'corriger', 'ajouter', 'rattacher', 'ecarter']) {
    assert.equal(lireAgir({ geste, id: ID }).ok, true, geste);
  }
  assert.equal(lireAgir({ geste: 'supprimer', id: ID }).ok, false);
  assert.equal(lireAgir({ id: ID }).ok, false);
  assert.equal(lireAgir({ geste: 'accepter', id: 'abc' }).ok, false);
  assert.equal(lireAgir({ geste: 'accepter' }).ok, false);
  assert.equal(lireAgir(null).ok, false);
  assert.equal(lireAgir({ geste: 'accepter', id: ID, correction: [1] }).ok, false);
  assert.equal(lireAgir({ geste: 'accepter', id: ID, correction: 'x' }).ok, false);
  const a = lireAgir({ geste: 'corriger', id: ID, correction: { cle: 'a' }, auteur: 'x'.repeat(500) });
  assert.deepEqual(a.correction, { cle: 'a' });
  assert.equal(a.auteur.length, 200);
  const b = lireAgir({ geste: 'accepter', id: ID });
  assert.equal(b.correction, null);
  assert.equal(b.auteur, null);
});

test('lot : clés connues, tableaux, 2 000 éléments au plus', () => {
  assert.equal(lireCharger({ lot: { marques: [{ cle: 'a' }] } }).ok, true);
  assert.equal(lireCharger({}).ok, false);
  assert.equal(lireCharger({ lot: [] }).ok, false);
  assert.equal(lireCharger({ lot: {} }).ok, false);
  assert.equal(lireCharger({ lot: { inconnue: [1] } }).ok, false);
  assert.equal(lireCharger({ lot: { marques: {} } }).ok, false);
  const pile = { marques: new Array(1000).fill({}), modeles: new Array(1000).fill({}) };
  assert.equal(lireCharger({ lot: pile }).ok, true);
  const trop = { marques: new Array(1000).fill({}), modeles: new Array(1000).fill({}), alias: [{}] };
  assert.equal(lireCharger({ lot: trop }).ok, false);
  assert.equal(lireCharger({ lot: { marques: new Array(2001).fill({}) } }).ok, false);
});

test('refus de la base traduits en réponses', () => {
  assert.deepEqual(reponseErreurReference({ code: 'P0002', message: 'cible_introuvable' }), { statut: 404, corps: { error: 'introuvable' } });
  assert.deepEqual(reponseErreurReference({ code: 'P0002', message: 'proposition_introuvable' }), { statut: 404, corps: { error: 'introuvable' } });
  assert.deepEqual(reponseErreurReference({ code: '22023', message: 'correction_invalide' }), { statut: 400, corps: { error: 'invalid_body' } });
  for (const m of ['deja_traitee', 'cible_inconnue', 'marque_modifiee', 'geste_inconnu']) {
    assert.deepEqual(reponseErreurReference({ code: 'P0001', message: m }), { statut: 409, corps: { error: m } });
  }
});

test('une erreur inconnue ne laisse rien fuir', () => {
  assert.deepEqual(reponseErreurReference({ code: 'XX000', message: 'secret interne' }), { statut: 500, corps: { error: 'ecriture_impossible' } });
  assert.deepEqual(reponseErreurReference({ code: 'P0001', message: 'relation "x" does not exist' }), { statut: 500, corps: { error: 'ecriture_impossible' } });
  assert.deepEqual(reponseErreurReference(null), { statut: 500, corps: { error: 'ecriture_impossible' } });
});

test('contraintes de la base : codes stables, jamais le message brut', () => {
  const brut = 'duplicate key value violates unique constraint "ref_marques_pkey" Key (cle)=(edilkamin)';
  assert.deepEqual(reponseErreurReference({ code: '23505', message: brut }), { statut: 409, corps: { error: 'cle_existante' } });
  assert.deepEqual(reponseErreurReference({ code: '23503', message: 'insert or update on table "ref_modeles" violates foreign key' }), { statut: 409, corps: { error: 'reference_inconnue' } });
  assert.deepEqual(reponseErreurReference({ code: '23514', message: 'new row violates check constraint "ref_marques_cle_check"' }), { statut: 400, corps: { error: 'valeur_refusee' } });
  assert.deepEqual(reponseErreurReference({ code: '22P02', message: 'invalid input syntax for type bigint: "abc"' }), { statut: 400, corps: { error: 'invalid_body' } });
  for (const code of ['23505', '23503', '23514', '22P02']) {
    assert.ok(!JSON.stringify(reponseErreurReference({ code, message: brut })).includes('ref_marques'));
  }
});

test('alarme : la correction d une proposition garde la carte facultative, mais non vide si fournie', () => {
  const ok = lireAgir({ geste: 'ajouter', id: ID, correction: { cle: 'e_01', code: 'E01', libelle: 'Alarme' } });
  assert.equal(ok.ok, true);
  assert.equal(lireAgir({ geste: 'ajouter', id: ID, correction: { cle: 'e_01', code: 'E01', libelle: 'A', electronique: 'carte_a' } }).ok, true);
  for (const electronique of ['', '  ', 5, null]) {
    const r = lireAgir({ geste: 'ajouter', id: ID, correction: { cle: 'e_01', code: 'E01', libelle: 'A', electronique } });
    assert.equal(r.ok, false, String(electronique));
  }
});

test('lot : alarmes, concepts et héritages acceptés ; alarme sans carte refusée avant tout appel', () => {
  const alarme = { cle: 'a1', electronique: 'carte_a', code: 'E01', libelle: 'Alarme' };
  assert.equal(lireCharger({ lot: { alarmes: [alarme] } }).ok, true);
  assert.equal(lireCharger({ lot: { alarmes: [{ ...alarme, actif: false }] } }).ok, true);
  assert.equal(lireCharger({ lot: { concepts: [{ cle: 'c1', metier: 'poele', famille_concept: 'sujet', libelle: 'X', mots: ['a'] }] } }).ok, true);
  assert.equal(lireCharger({ lot: { metier_heritages: [{ metier: 'a', herite_de: 'b' }] } }).ok, true);
  for (const electronique of [undefined, '', '  ', 3]) {
    const r = lireCharger({ lot: { alarmes: [{ ...alarme, electronique }] } });
    assert.equal(r.ok, false, String(electronique));
    assert.match(r.detail, /electronique/);
  }
  assert.equal(lireCharger({ lot: { alarmes: ['x'] } }).ok, false);
  assert.equal(lireCharger({ lot: { metier_heritages: [{ metier: 'a' }] } }).ok, false);
  assert.equal(lireCharger({ lot: { metier_heritages: [{ metier: '', herite_de: 'b' }] } }).ok, false);
  const trop = { alarmes: new Array(2001).fill(alarme) };
  assert.equal(lireCharger({ lot: trop }).ok, false);
});

test('refus de la tranche 3 : cycle, carte déplacée, alarme sans carte', () => {
  assert.deepEqual(reponseErreurReference({ code: 'P0001', message: 'heritage_cycle' }), { statut: 400, corps: { error: 'heritage_cycle' } });
  assert.deepEqual(reponseErreurReference({ code: 'P0001', message: 'electronique_modifiee' }), { statut: 400, corps: { error: 'electronique_modifiee' } });
  assert.deepEqual(reponseErreurReference({ code: '23502', message: 'null value in column "electronique" of relation "ref_alarmes"' }), { statut: 400, corps: { error: 'valeur_refusee' } });
  assert.deepEqual(reponseErreurReference({ code: '23503', message: 'alias_alarme_inconnue' }), { statut: 409, corps: { error: 'reference_inconnue' } });
  assert.deepEqual(reponseErreurReference({ code: '22023', message: 'correction_invalide' }), { statut: 400, corps: { error: 'invalid_body' } });
  assert.ok(!JSON.stringify(reponseErreurReference({ code: '23502', message: 'ref_alarmes' })).includes('ref_alarmes'));
});

test('lot : une alarme dont le code est un message d\'afficheur est acceptée ; un code sans lettre ni chiffre refusé avant tout appel', () => {
  const alarme = { cle: 'invicta_granules_no_pellet', electronique: 'invicta_granules', code: 'NO PELLET', libelle: 'No pellet' };
  assert.equal(lireCharger({ lot: { alarmes: [alarme] } }).ok, true);
  assert.equal(lireCharger({ lot: { alarmes: [{ ...alarme, code: 'ALLUM. RATÉ' }] } }).ok, true);
  assert.equal(lireCharger({ lot: { alarmes: [{ ...alarme, code: 'A05' }] } }).ok, true);
  for (const code of [undefined, '', '...', ' - ', 5]) {
    const r = lireCharger({ lot: { alarmes: [{ ...alarme, code }] } });
    assert.equal(r.ok, false, String(code));
    assert.match(r.detail, /code/);
  }
});
