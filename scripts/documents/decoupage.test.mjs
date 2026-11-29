// node --test scripts/documents/decoupage.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decouperDocument } from '../../src/lib/documents/decoupage.js';
import { DECOUPAGE } from '../../src/lib/documents/reglages.js';

const phrase = (mot, n) => Array.from({ length: n }, (_, i) => `${mot}${i} est une phrase de texte ordinaire.`).join(' ');
const compact = (s) => s.replace(/\s+/g, '');

test('une page courte est jointe à la suivante, pages exactes', () => {
  const p = decouperDocument({ titre: 'Notice X', pages: [{ page: 1, texte: 'a'.repeat(100) }, { page: 2, texte: phrase('b', 20) }] });
  assert.equal(p.length, 1);
  assert.equal(p[0].pageDebut, 1);
  assert.equal(p[0].pageFin, 2);
  assert.equal(p[0].ordre, 0);
});

test('une page qui atteint le minimum fait son passage ; les passages suivent l’ordre des pages', () => {
  const p = decouperDocument({ titre: 'N', pages: [{ page: 3, texte: phrase('a', 12) }, { page: 4, texte: phrase('b', 12) }] });
  assert.equal(p.length, 2);
  assert.deepEqual(p.map((x) => [x.ordre, x.pageDebut, x.pageFin]), [[0, 3, 3], [1, 4, 4]]);
});

test('une longue page est coupée aux paragraphes, sans dépasser le maximum', () => {
  const paragraphes = Array.from({ length: 8 }, (_, i) => phrase(`p${i}_`, 16)); // ≈ 700 caractères chacun
  const p = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: paragraphes.join('\n\n') }] });
  assert.ok(p.length >= 3, `au moins 3 passages attendus, ${p.length} rendus`);
  for (const x of p) assert.ok(x.contenu.length <= DECOUPAGE.cible_max, `passage de ${x.contenu.length} caractères`);
  // Coupe aux paragraphes : chaque passage commence au début d'un paragraphe.
  for (const x of p) assert.match(x.contenu, /^p\d_0 est/);
  for (const x of p.slice(0, -1)) assert.ok(x.contenu.length >= DECOUPAGE.minimum);
});

test('un texte sans aucun saut de ligne est coupé en fin de phrase, jamais au milieu d’un mot', () => {
  const p = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: phrase('mot', 200) }] });
  assert.ok(p.length >= 4);
  for (const x of p) {
    assert.ok(x.contenu.length <= DECOUPAGE.cible_max);
    assert.match(x.contenu, /^mot\d+ est/);
    assert.match(x.contenu, /ordinaire\.$/);
  }
});

test('un titre (majuscules ou numéroté) ouvre une section', () => {
  const texte = [phrase('intro', 12), 'ENTRETIEN DU POÊLE', phrase('nettoyage', 12), '3.2 Remplacement de la vitre', phrase('vitre', 12)].join('\n');
  const p = decouperDocument({ titre: 'N', pages: [{ page: 7, texte }] });
  assert.equal(p.length, 3);
  assert.equal(p[0].titreSection, null);
  assert.equal(p[1].titreSection, 'ENTRETIEN DU POÊLE');
  assert.match(p[1].contenu, /^ENTRETIEN DU POÊLE\n/);
  assert.equal(p[2].titreSection, '3.2 Remplacement de la vitre');
});

test('un en-tête répété de page en page n’est pas un titre de section', () => {
  const pages = Array.from({ length: 5 }, (_, i) => ({ page: i + 1, texte: `FRANÇAIS\n${phrase(`page${i}_`, 12)}\nINVICTA` }));
  const p = decouperDocument({ titre: 'N', pages });
  assert.equal(p.length, 5);
  for (const x of p) assert.equal(x.titreSection, null);
});

test('un tableau n’est jamais coupé s’il tient dans le maximum', () => {
  const tableau = Array.from({ length: 30 }, (_, i) => `Repère ${i} | Référence 10900${i} | Désignation de la pièce ${i}`).join('\n'); // ≈ 1 700 car.
  const p = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: `${phrase('avant', 14)}\n\n${tableau}\n\n${phrase('apres', 14)}` }] });
  const avecTableau = p.filter((x) => x.contenu.includes('Repère 0 |'));
  assert.equal(avecTableau.length, 1);
  assert.ok(avecTableau[0].contenu.includes('Repère 29 |'), 'le tableau est entier dans un seul passage');
});

test('en-tête de contexte : document, page(s), section, puis le contenu', () => {
  const p = decouperDocument({ titre: 'Notice X', pages: [{ page: 1, texte: 'a'.repeat(100) }, { page: 2, texte: `ENTRETIEN ANNUEL\n${phrase('b', 20)}` }] });
  assert.equal(p[0].contenuIndexe, `[Document : Notice X] [Pages 1-2] [Section : ENTRETIEN ANNUEL]\n${p[0].contenu}`);
  const q = decouperDocument({ titre: 'Notice X', pages: [{ page: 9, texte: phrase('c', 12) }] });
  assert.equal(q[0].contenuIndexe, `[Document : Notice X] [Page 9]\n${q[0].contenu}`);
  assert.equal(decouperDocument({ titre: '', pages: [{ page: 1, texte: phrase('c', 12) }] })[0].contenuIndexe.startsWith('[Document : sans titre] [Page 1]'), true);
});

test('pages vides ignorées ; document sans texte ou entrée invalide → []', () => {
  assert.deepEqual(decouperDocument({ titre: 'N', pages: [{ page: 1, texte: '' }, { page: 2, texte: '   \n ' }] }), []);
  assert.deepEqual(decouperDocument({ titre: 'N', pages: [] }), []);
  assert.deepEqual(decouperDocument({ titre: 'N', pages: null }), []);
  assert.deepEqual(decouperDocument(null), []);
  const p = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: '' }, { page: 2, texte: phrase('a', 12) }] });
  assert.deepEqual([p[0].pageDebut, p[0].pageFin], [2, 2]);
});

test('aucune perte, aucune réécriture : le contenu des passages est le texte des pages, dans l’ordre', () => {
  const tableau = Array.from({ length: 80 }, (_, i) => `R${i} | 10900${i} | Pièce ${i} avec une désignation plutôt longue`).join('\n'); // > maximum
  const pages = [
    { page: 1, texte: `NOTICE\n${phrase('a', 5)}` },
    { page: 2, texte: `${phrase('b', 90)}\n\n1. Installation\n${phrase('c', 30)}` },
    { page: 3, texte: tableau },
    { page: 4, texte: 'x'.repeat(5000) },
    { page: 5, texte: 'Fin.' },
  ];
  const p = decouperDocument({ titre: 'N', pages });
  assert.equal(compact(p.map((x) => x.contenu).join('')), compact(pages.map((x) => x.texte).join('')));
  assert.deepEqual(p.map((x) => x.ordre), p.map((_, i) => i));
  for (let i = 1; i < p.length; i += 1) assert.ok(p[i].pageDebut >= p[i - 1].pageDebut);
  for (const x of p) assert.ok(x.pageDebut <= x.pageFin);
});
