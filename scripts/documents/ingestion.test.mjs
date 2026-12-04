// node --test scripts/documents/ingestion.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etapeSuivante, cheminCopieCommune, lignesDePassages, enLots, estimationDuDocument, resumeEstimations, COUT_LECTURE_PAGE_USD } from '../../src/lib/documents/ingestion.js';

const base = { couche: 'commune', copieCommune: true, texte: 'pret', passagesEcrits: true, vecteursEcrits: true };

test('etapeSuivante : la chaîne complète d’un document commun', () => {
  assert.equal(etapeSuivante({ ...base, copieCommune: false, texte: 'absent', passagesEcrits: false, vecteursEcrits: false }), 'copier');
  assert.equal(etapeSuivante({ ...base, texte: 'absent', passagesEcrits: false, vecteursEcrits: false }), 'preparer');
  assert.equal(etapeSuivante({ ...base, texte: 'en_cours', passagesEcrits: false, vecteursEcrits: false }), 'preparer');
  assert.equal(etapeSuivante({ ...base, passagesEcrits: false, vecteursEcrits: false }), 'decouper');
  assert.equal(etapeSuivante({ ...base, vecteursEcrits: false }), 'vectoriser');
  assert.equal(etapeSuivante(base), 'terminer');
});

test('etapeSuivante : seule la couche commune est traitée ; un texte en échec arrête le document', () => {
  for (const couche of ['dossier', 'entreprise', 'personnel', '', undefined]) {
    assert.equal(etapeSuivante({ ...base, couche }), 'ignorer');
  }
  assert.equal(etapeSuivante({ ...base, texte: 'echec', passagesEcrits: false, vecteursEcrits: false }), 'echec');
  assert.equal(etapeSuivante(null), 'ignorer');
});

test('cheminCopieCommune : un nom de fichier sûr tiré de l’empreinte', () => {
  assert.equal(cheminCopieCommune('etag:abc123'), 'etag_abc123.pdf');
  assert.equal(cheminCopieCommune('md5:AB12-3'), 'md5_ab12-3.pdf');
  assert.equal(cheminCopieCommune('chemin:3c68/equipments/x/../y.pdf'), null);
  assert.equal(cheminCopieCommune(''), null);
  assert.equal(cheminCopieCommune(null), null);
});

test('lignesDePassages : forme attendue par rag_passages_ecrire, un id par passage', () => {
  const passages = [
    { ordre: 0, pageDebut: 1, pageFin: 2, titreSection: 'S', contenu: 'a', contenuIndexe: '[Document : N] [Pages 1-2] [Section : S]\na' },
    { ordre: 1, pageDebut: 3, pageFin: 3, titreSection: null, contenu: 'b', contenuIndexe: 'b' },
  ];
  let n = 0;
  const lignes = lignesDePassages(passages, () => `id-${n++}`);
  assert.deepEqual(lignes, [
    { id: 'id-0', ordre: 0, page_debut: 1, page_fin: 2, titre_section: 'S', contenu: 'a', contenu_indexe: '[Document : N] [Pages 1-2] [Section : S]\na' },
    { id: 'id-1', ordre: 1, page_debut: 3, page_fin: 3, titre_section: null, contenu: 'b', contenu_indexe: 'b' },
  ]);
});

test('enLots : lots de 100 par défaut, ordre conservé', () => {
  const t = Array.from({ length: 230 }, (_, i) => i);
  assert.deepEqual(enLots(t).map((l) => l.length), [100, 100, 30]);
  assert.deepEqual(enLots(t).flat(), t);
  assert.deepEqual(enLots([], 10), []);
  assert.deepEqual(enLots([1, 2, 3], 2), [[1, 2], [3]]);
});

test('estimationDuDocument : pages à lire par l’image et coût estimé, sans appel', () => {
  // 56 pages dont 9 à lire par l'image, 87 passages de ~1 100 caractères
  const e = estimationDuDocument({ nbPages: 56, pagesALire: 9, caracteres: 96000 });
  assert.equal(e.nb_pages, 56);
  assert.equal(e.pages_a_lire, 9);
  assert.ok(Math.abs(e.cout_lecture_usd - 9 * 0.018) < 1e-9, `lecture ${e.cout_lecture_usd}`);
  assert.ok(e.cout_vecteurs_usd > 0 && e.cout_vecteurs_usd < 0.01, `vecteurs ${e.cout_vecteurs_usd}`);
  assert.equal(estimationDuDocument({ nbPages: 10, pagesALire: 0, caracteres: 5000 }).cout_lecture_usd, 0);
});

test('resumeEstimations : totaux du stock, documents non mesurés comptés à part', () => {
  const r = resumeEstimations([
    { nb_pages: 56, pages_a_lire: 9, cout_lecture_usd: 0.09, cout_vecteurs_usd: 0.0005 },
    { nb_pages: 10, pages_a_lire: 0, cout_lecture_usd: 0, cout_vecteurs_usd: 0.0001 },
    null,
  ]);
  assert.deepEqual({ documents: r.documents, mesures: r.mesures, non_mesures: r.non_mesures, pages: r.pages, pages_a_lire: r.pages_a_lire },
    { documents: 3, mesures: 2, non_mesures: 1, pages: 66, pages_a_lire: 9 });
  assert.ok(Math.abs(r.cout_usd - 0.0906) < 1e-9);
});

test('coût mesuré de la lecture par l’image : 0,018 $ la page', () => {
  assert.equal(COUT_LECTURE_PAGE_USD, 0.018);
});
