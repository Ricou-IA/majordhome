// Règles du banc de réponses (scripts/documents/banc-reponse-regles.mjs) : passages donnés au modèle, notation, résumé,
// requêtes envoyées à la base. Le banc lui-même (banc-reponse.mjs) n'appelle rien dans ces tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { noterReponse, passagesDepuisLignes, resumerReponses, sqlAppareils } from './banc-reponse-regles.mjs';
import { sqlRecherche } from './banc-recherche-regles.mjs';

const ORG = '3c68193e-783b-4aa9-bc0d-fb2ce21e99b1';
const D1 = '11111111-1111-4111-8111-111111111111';
const D2 = '22222222-2222-4222-8222-222222222222';
const ligne = (documentId, titre, debut, fin) => ({ passage_id: `p-${documentId}-${debut}`, document_id: documentId, titre, document_type: 'notice',
  page_debut: debut, page_fin: fin, titre_section: null, contenu: 'texte', bucket: 'documents-communs', storage_path: 'etag_x.pdf', score: 1 });
const verif = (citations, plus = {}) => ({ ok: true, reponse: 'x', rienTrouve: false, citations, dApresLaFiche: false, etapes: [], sansSource: citations.length === 0, ...plus });
const question = (plus = {}) => ({ documentContient: 'Notice', page: 12, absent: false, ...plus });

test('passagesDepuisLignes : ordre de la recherche gardé, appareils du document', () => {
  const lignes = [ligne(D2, 'Fiche', 3, 3), ligne(D1, 'Notice Lodi', 11, 12)];
  const liens = [{ document_id: D1, appareil: 'INVICTA Lodi 7' }, { document_id: D1, appareil: 'INVICTA Lodi 10' }];
  const p = passagesDepuisLignes(lignes, liens, 8);
  assert.deepEqual(p.map((x) => [x.rang, x.documentId]), [[1, D2], [2, D1]]);
  assert.deepEqual(p[1].appareils, ['INVICTA Lodi 7', 'INVICTA Lodi 10']);
  assert.deepEqual(p[0].appareils, []);
  assert.equal(p[1].chemin, 'etag_x.pdf');
  assert.equal(p[1].contenu, 'texte');
  assert.equal(passagesDepuisLignes(lignes, [], 1).length, 1);
  // niveau d'autorité et édition remplaçante transmis : sans eux, le banc ne verrait pas l'ordre « règle d'abord » (R805)
  const [norme] = passagesDepuisLignes([{ ...ligne(D1, 'NF DTU', 3, 3), autorite: 1, remplace_par_titre: 'NF DTU 2023' }], [], 8);
  assert.deepEqual([norme.autorite, norme.remplacePar, p[0].autorite], [1, 'NF DTU 2023', null]);
  // question bornée à un modèle : ce modèle est nommé en premier, comme dans l'edge
  assert.deepEqual(passagesDepuisLignes(lignes, liens, 8, 'INVICTA Lodi 10')[1].appareils, ['INVICTA Lodi 10', 'INVICTA Lodi 7']);
});

test('page attendue 12 citée par un passage des pages 11-12 : page citée (à une page près)', () => {
  const passages = passagesDepuisLignes([ligne(D1, 'Notice Lodi', 11, 12)], [], 8);
  assert.deepEqual(noterReponse(question(), { passages, verif: verif([1]) }), { pageCitee: true, documentCite: true, refusJuste: null, sansSource: false, illisible: false });
  const loin = passagesDepuisLignes([ligne(D1, 'Notice Lodi', 20, 21)], [], 8);
  assert.equal(noterReponse(question(), { passages: loin, verif: verif([1]) }).pageCitee, false);
  assert.equal(noterReponse(question(), { passages: loin, verif: verif([1]) }).documentCite, true);
});

test('citation d\'un autre document : document non cité', () => {
  const passages = passagesDepuisLignes([{ ...ligne(D2, 'Fiche technique', 12, 12), score: 2 }, ligne(D1, 'Notice Lodi', 12, 12)], [], 8);
  const n = noterReponse(question(), { passages, verif: verif([1]) });
  assert.equal(n.documentCite, false);
  assert.equal(n.pageCitee, false);
});

test('sans page attendue : seule la présence du document est notée', () => {
  const passages = passagesDepuisLignes([ligne(D1, 'Notice Lodi', 3, 3)], [], 8);
  const n = noterReponse(question({ page: null }), { passages, verif: verif([1]) });
  assert.equal(n.pageCitee, null);
  assert.equal(n.documentCite, true);
});

test('question sans réponse dans la documentation : le refus est juste', () => {
  const passages = passagesDepuisLignes([ligne(D1, 'Notice Lodi', 3, 3)], [], 8);
  const refus = verif([], { rienTrouve: true, reponse: '', sansSource: false });
  assert.deepEqual(noterReponse(question({ absent: true }), { passages, verif: refus }), { pageCitee: null, documentCite: null, refusJuste: true, sansSource: false, illisible: false });
  assert.equal(noterReponse(question({ absent: true }), { passages, verif: verif([1]) }).refusJuste, false);
});

test('réponse illisible ou sans source', () => {
  const passages = passagesDepuisLignes([ligne(D1, 'Notice Lodi', 12, 12)], [], 8);
  assert.deepEqual(noterReponse(question(), { passages, verif: { ok: false, brut: '…' } }), { pageCitee: false, documentCite: false, refusJuste: null, sansSource: false, illisible: true });
  assert.equal(noterReponse(question(), { passages, verif: verif([]) }).sansSource, true);
});

test('resumerReponses : zéros sans division par zéro, puis des comptes', () => {
  assert.deepEqual(resumerReponses([]), {
    total: 0, pagesAttendues: 0, pageCitee: 0, documentsAttendus: 0, documentCite: 0, refusAttendus: 0, refusJustes: 0,
    sansSource: 0, illisibles: 0, erreurs: 0, nonValidees: 0, coutMoyenUsd: 0, coutMaxUsd: 0, dureeP50Ms: 0,
  });
  const r = resumerReponses([
    { valide: true, note: { pageCitee: true, documentCite: true, refusJuste: null, sansSource: false, illisible: false }, coutUsd: 0.002, dureeMs: 3000 },
    { valide: false, note: { pageCitee: false, documentCite: true, refusJuste: null, sansSource: true, illisible: false }, coutUsd: 0.004, dureeMs: 5000 },
    { valide: true, note: { pageCitee: null, documentCite: null, refusJuste: true, sansSource: false, illisible: false }, coutUsd: null, dureeMs: 1000 },
    { valide: true, note: null, erreur: 'HTTP 500', coutUsd: null, dureeMs: 10 },
  ]);
  assert.deepEqual([r.total, r.pagesAttendues, r.pageCitee, r.documentsAttendus, r.documentCite, r.refusAttendus, r.refusJustes, r.sansSource, r.erreurs, r.nonValidees],
    [4, 2, 1, 2, 2, 1, 1, 1, 1, 1]);
  assert.ok(Math.abs(r.coutMoyenUsd - 0.003) < 1e-9);
  assert.equal(r.coutMaxUsd, 0.004);
  assert.equal(r.dureeP50Ms, 3000);
});

test('sqlAppareils : une instruction de lecture, identifiants contrôlés', () => {
  const s = sqlAppareils({ orgId: ORG, documentIds: [D1, D2] });
  assert.match(s, /public\.rag_documents_appareils\(/);
  assert.match(s, new RegExp(`'${D1}'::uuid, '${D2}'::uuid`));
  assert.doesNotMatch(s, /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b|;/i);
  assert.throws(() => sqlAppareils({ orgId: ORG, documentIds: ["x'); DROP TABLE a; --"] }), /identifiant/);
  assert.throws(() => sqlAppareils({ orgId: 'abc', documentIds: [D1] }), /identifiant/);
  assert.throws(() => sqlAppareils({ orgId: ORG, documentIds: [] }), /document/);
});

test('sqlRecherche : contenu entier sur demande, extrait de 200 caractères par défaut', () => {
  const base = { userId: ORG, orgId: ORG, modele: 'm', vecteur: null, requeteMots: 'lodi', nombre: 8, equipmentModelId: null, poidsCommune: 1, seuil: 0.35 };
  assert.match(sqlRecherche(base), /left\(r\.contenu, 200\) AS extrait/);
  const entier = sqlRecherche({ ...base, contenuEntier: true });
  assert.doesNotMatch(entier, /left\(r\.contenu/);
  assert.match(entier, /r\.contenu, r\.bucket, r\.storage_path/);
});
