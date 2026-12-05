// node --test scripts/documents/elargissement.test.mjs — élargissement aux documents courts (module pur).
// Cas d'origine (2026-12-04) : « donne-moi la liste des codes erreurs » sur un CDC LP9 ; le guide des alarmes tient en
// 11 passages, la recherche n'en ramenait qu'un (page 3), la réponse disait « pas de liste complète ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ELARGISSEMENT, documentsAElargir, elargirPassages } from '../../src/lib/documents/reponseQuestion.js';

const trouve = (id, doc, extra = {}) => ({
  passage_id: id, document_id: doc, titre: `Titre ${doc}`, document_type: 'procedure', bucket: 'documents-communs',
  storage_path: `${doc}.pdf`, page_debut: 1, page_fin: 1, titre_section: null, contenu: `contenu ${id}`, score: 1, ...extra,
});
const complet = (doc, n, longueur = 10) => Array.from({ length: n }, (_, i) => ({
  passage_id: `${doc}-${i}`, document_id: doc, page_debut: 1 + Math.floor(i / 3), page_fin: 1 + Math.floor(i / 3),
  titre_section: `S${i}`, contenu: 'x'.repeat(longueur),
}));

test('réglages : seuil de document court, budget borné', () => {
  assert.equal(ELARGISSEMENT.passagesDocumentMax, 15);
  assert.ok(ELARGISSEMENT.caracteresMax > 0 && ELARGISSEMENT.caracteresMax <= 30000);
  assert.ok(ELARGISSEMENT.passagesTotalMax >= 20);
});

test('documents à élargir : ordre du classement, sans doublon, borné', () => {
  const lignes = [trouve('a', 'd1'), trouve('b', 'd2'), trouve('c', 'd1'), trouve('d', 'd3'), trouve('e', 'd4')];
  assert.deepEqual(documentsAElargir(lignes), ['d1', 'd2', 'd3', 'd4']);
  assert.deepEqual(documentsAElargir(lignes, 2), ['d1', 'd2']);
  assert.deepEqual(documentsAElargir(null), []);
  assert.deepEqual(documentsAElargir([{ document_id: '' }, {}]), []);
});

test('cas du guide des alarmes : un passage trouvé fait lire tout le document, dans son ordre', () => {
  const guide = complet('guide', 11);
  const lignes = [trouve('guide-7', 'guide', { page_debut: 3, page_fin: 3 })];
  const { lignes: sortie, elargis } = elargirPassages(lignes, new Map([['guide', guide]]));
  assert.deepEqual(elargis, ['guide']);
  assert.deepEqual(sortie.map((l) => l.passage_id), guide.map((p) => p.passage_id));
  // pages et sections du passage, fichier et titre du document
  assert.equal(sortie[0].page_debut, 1);
  assert.equal(sortie[10].titre_section, 'S10');
  assert.ok(sortie.every((l) => l.titre === 'Titre guide' && l.storage_path === 'guide.pdf'));
});

test('document long (non rendu par la base) : seuls ses passages trouvés partent, à leur place', () => {
  const lignes = [trouve('n1', 'notice'), trouve('g1', 'guide-1'), trouve('n2', 'notice')];
  const { lignes: sortie, elargis } = elargirPassages(lignes, new Map([['guide-1', complet('guide', 3).map((p, i) => ({ ...p, passage_id: i === 1 ? 'g1' : `g-${i}`, document_id: 'guide-1' }))]]));
  assert.deepEqual(elargis, ['guide-1']);
  assert.deepEqual(sortie.map((l) => l.passage_id), ['n1', 'g-0', 'g1', 'g-2', 'n2']);
});

test('plusieurs passages trouvés du même document court : le document une seule fois', () => {
  const guide = complet('guide', 4);
  const lignes = [trouve('guide-2', 'guide'), trouve('autre', 'd2'), trouve('guide-0', 'guide')];
  const { lignes: sortie } = elargirPassages(lignes, new Map([['guide', guide]]));
  assert.deepEqual(sortie.map((l) => l.passage_id), ['guide-0', 'guide-1', 'guide-2', 'guide-3', 'autre']);
  assert.equal(new Set(sortie.map((l) => l.passage_id)).size, sortie.length);
});

test('budget : un document qui ferait dépasser les caractères ajoutés n’est pas élargi', () => {
  const lignes = [trouve('a-0', 'a'), trouve('b-0', 'b')];
  const complets = new Map([['a', complet('a', 5, 100)], ['b', complet('b', 5, 100)]]);
  const { lignes: sortie, elargis } = elargirPassages(lignes, complets, { caracteresMax: 450 });
  // a ajoute 4 × 100 = 400 ≤ 450 ; b ajouterait 400 de plus : refusé, son passage trouvé part seul
  assert.deepEqual(elargis, ['a']);
  assert.deepEqual(sortie.map((l) => l.passage_id), ['a-0', 'a-1', 'a-2', 'a-3', 'a-4', 'b-0']);
});

test('les passages trouvés partent toujours, même sans élargissement possible', () => {
  const lignes = [trouve('a', 'd1'), trouve('b', 'd2')];
  const { lignes: sortie, elargis } = elargirPassages(lignes, new Map());
  assert.deepEqual(sortie.map((l) => l.passage_id), ['a', 'b']);
  assert.deepEqual(elargis, []);
  assert.deepEqual(elargirPassages(null, null).lignes, []);
});

test('plafond de passages : l’élargissement ne chasse jamais un passage trouvé', () => {
  const lignes = [trouve('a-0', 'a'), trouve('x', 'x'), trouve('y', 'y')];
  const { lignes: sortie, elargis } = elargirPassages(lignes, new Map([['a', complet('a', 10)]]), { passagesTotalMax: 11 });
  // 10 passages de a + x + y = 12 > 11 : a n'est pas élargi
  assert.deepEqual(elargis, []);
  assert.deepEqual(sortie.map((l) => l.passage_id), ['a-0', 'x', 'y']);
});

test('version de document différente (passage trouvé absent du document rendu) : pas d’élargissement', () => {
  const lignes = [trouve('ancien', 'a')];
  const { lignes: sortie, elargis } = elargirPassages(lignes, new Map([['a', complet('a', 3)]]));
  assert.deepEqual(elargis, []);
  assert.deepEqual(sortie.map((l) => l.passage_id), ['ancien']);
});
