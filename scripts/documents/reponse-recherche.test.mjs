// node --test scripts/documents/reponse-recherche.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validerParametres, mettreEnForme, extraitDe, libellePages, CODES_RECHERCHE } from '../../src/lib/documents/reponseRecherche.js';

const ORG = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
const ID = '62cd2073-96e0-4300-adae-4c1bb8934546';

test('validerParametres : question obligatoire, 500 caractères au plus', () => {
  assert.deepEqual(validerParametres({ org_id: ORG, question: '  ' }), { ok: false, code: 'question_requise' });
  assert.deepEqual(validerParametres({ org_id: ORG }), { ok: false, code: 'question_requise' });
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'a'.repeat(501) }), { ok: false, code: 'question_trop_longue' });
  assert.deepEqual(validerParametres({ org_id: 'x', question: 'vitre' }), { ok: false, code: 'identifiant_invalide' });
  assert.deepEqual(validerParametres(null), { ok: false, code: 'identifiant_invalide' });
});

test('validerParametres : valeurs par défaut et bornes', () => {
  const r = validerParametres({ org_id: ORG, question: '  vitre fêlée ' });
  assert.deepEqual(r, { ok: true, params: { orgId: ORG, question: 'vitre fêlée', couches: ['commune', 'entreprise', 'dossier'], clientId: null, equipmentModelId: null, nombre: 8, genre: null } });
  assert.equal(validerParametres({ org_id: ORG, question: 'x', nombre: 20 }).params.nombre, 20);
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', nombre: 21 }), { ok: false, code: 'nombre_invalide' });
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', nombre: 0 }), { ok: false, code: 'nombre_invalide' });
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', nombre: '8' }), { ok: false, code: 'nombre_invalide' });
});

test('validerParametres : couches parmi les quatre, sans doublon ; identifiants en uuid', () => {
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', couches: ['commune', 'commune', 'dossier'] }).params.couches, ['commune', 'dossier']);
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', couches: ['commune', 'secret'] }), { ok: false, code: 'couches_invalides' });
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', couches: [] }), { ok: false, code: 'couches_invalides' });
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', couches: 'commune' }), { ok: false, code: 'couches_invalides' });
  assert.equal(validerParametres({ org_id: ORG, question: 'x', client_id: ID, equipment_model_id: ID }).params.clientId, ID);
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', client_id: '1 OR 1=1' }), { ok: false, code: 'identifiant_invalide' });
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', equipment_model_id: 12 }), { ok: false, code: 'identifiant_invalide' });
});

test('validerParametres : genre connu, jamais avec un client ou un modèle', () => {
  assert.equal(validerParametres({ org_id: ORG, question: 'x', genre: 'regles' }).params.genre, 'regles');
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', genre: "regles' OR 1=1" }), { ok: false, code: 'genre_invalide' });
  assert.deepEqual(validerParametres({ org_id: ORG, question: 'x', genre: 'notices', client_id: ID }), { ok: false, code: 'genre_invalide' });
});

test('libellePages : « p. 52 » ou « p. 52-53 »', () => {
  assert.equal(libellePages(52, 52), 'p. 52');
  assert.equal(libellePages(52, 53), 'p. 52-53');
  assert.equal(libellePages(null, null), '');
});

test('extraitDe : 600 caractères au plus, jamais au milieu d’un mot', () => {
  assert.equal(extraitDe('court'), 'court');
  const long = Array.from({ length: 200 }, (_, i) => `mot${i}`).join(' ');
  const e = extraitDe(long);
  assert.ok(e.length <= 601, `${e.length} caractères`);
  assert.ok(e.endsWith('…'));
  assert.match(e, /mot\d+…$/);
  assert.ok(long.startsWith(e.slice(0, -1)));
  assert.equal(extraitDe('x'.repeat(700)).length, 601); // un seul mot : coupé net
  assert.equal(extraitDe(null), '');
});

test('mettreEnForme : la forme rendue à l’assistant, classée par score', () => {
  const lignes = [
    { passage_id: 'p2', document_id: 'd1', couche: 'commune', titre: 'Notice', document_type: 'notice', page_debut: 52, page_fin: 53, titre_section: null, contenu: 'b', similarite: null, score: 0.01, provenance: 'fulltext', bucket: 'documents-communs', storage_path: 'etag_x.pdf' },
    { passage_id: 'p1', document_id: 'd1', couche: 'commune', titre: 'Notice', document_type: 'notice', page_debut: 12, page_fin: 12, titre_section: 'ENTRETIEN', contenu: 'a', similarite: 0.91, score: 0.02, provenance: 'intersection', bucket: 'documents-communs', storage_path: 'etag_x.pdf' },
  ];
  assert.deepEqual(mettreEnForme(lignes), [
    { passageId: 'p1', documentId: 'd1', couche: 'commune', titre: 'Notice', typeDocument: 'notice', pages: 'p. 12', pageDebut: 12, section: 'ENTRETIEN', extrait: 'a', score: 0.02, similarite: 0.91, provenance: 'intersection', bucket: 'documents-communs', chemin: 'etag_x.pdf' },
    { passageId: 'p2', documentId: 'd1', couche: 'commune', titre: 'Notice', typeDocument: 'notice', pages: 'p. 52-53', pageDebut: 52, section: null, extrait: 'b', score: 0.01, similarite: null, provenance: 'fulltext', bucket: 'documents-communs', chemin: 'etag_x.pdf' },
  ]);
  assert.deepEqual(mettreEnForme(null), []);
});

test('codes de refus : chacun a son message', () => {
  for (const code of ['question_requise', 'question_trop_longue', 'couches_invalides', 'nombre_invalide', 'identifiant_invalide', 'non_autorise', 'donnee_client', 'module_ferme', 'recherche_indisponible']) {
    assert.ok(typeof CODES_RECHERCHE[code] === 'string' && CODES_RECHERCHE[code].length > 5, code);
  }
});
