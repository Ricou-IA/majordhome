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

// Bruit structurel (version 2, reprise du nœud 3.5g « Clean Document » d'Arpet, adaptée à un texte lu ligne à ligne) :
// en-têtes et pieds répétés, numéros de page qui suivent la numérotation. Rien d'autre n'est retiré.
const corps = (i) => phrase(`corps${i}_`, 14);

test('en-tête et pied répétés sur au moins la moitié des pages : retirés, quelle que soit leur longueur', () => {
  const long = 'NF DTU 24.1 P1-1-1 (P 51-201-1-1-1) Travaux de bâtiment - Travaux de fumisterie - Installation de systèmes';
  const pages = Array.from({ length: 6 }, (_, i) => ({ page: i + 1, texte: `${long}\n${corps(i)}\nÉditeur — reproduction interdite` }));
  const p = decouperDocument({ titre: 'N', pages });
  const tout = p.map((x) => x.contenu).join('\n');
  assert.doesNotMatch(tout, /Travaux de fumisterie - Installation/);
  assert.doesNotMatch(tout, /reproduction interdite/);
  for (let i = 0; i < 6; i += 1) assert.match(tout, new RegExp(`corps${i}_0 est une phrase`));
});

test('l’en-tête retiré du contenu reste une fois dans l’en-tête de contexte (recherche)', () => {
  const pages = Array.from({ length: 4 }, (_, i) => ({ page: i + 1, texte: `Poêle à bois ELO L référence P610244\n${corps(i)}` }));
  const p = decouperDocument({ titre: 'Notice', pages });
  for (const x of p) {
    assert.doesNotMatch(x.contenu, /ELO L référence/);
    assert.match(x.contenuIndexe, /^\[Document : Notice\] \[En-tête : Poêle à bois ELO L référence P610244\] \[Page/);
  }
  const sans = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: corps(1) }] });
  assert.match(sans[0].contenuIndexe, /^\[Document : N\] \[Page 1\]/);
});

test('une ligne répétée au MILIEU des pages, ou sur moins de la moitié des pages, reste', () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    page: i + 1,
    texte: [i < 2 ? 'Chapitre 1 — Généralités' : 'Chapitre 2 — Mise en œuvre', corps(i), corps(i + 30), corps(i + 40),
      'Distance de sécurité : 16 cm', corps(i + 10), corps(i + 50), corps(i + 60), 'fin de page'].join('\n'),
  }));
  const tout = decouperDocument({ titre: 'N', pages }).map((x) => x.contenu).join('\n');
  assert.match(tout, /Chapitre 1 — Généralités/);
  assert.equal(tout.match(/Distance de sécurité : 16 cm/g).length, 6);
});

test('numéros de page qui suivent la numérotation : retirés ; un nombre seul dans un tableau reste', () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    page: i + 1,
    // numérotation imprimée décalée de 2 (couverture et sommaire non numérotés), en bas de page
    texte: `${corps(i)}\nHauteur minimale\n40\ncm\n${corps(i + 20)}\n${i + 3}`,
  }));
  const p = decouperDocument({ titre: 'N', pages });
  const lignes = p.flatMap((x) => x.contenu.split('\n')).map((l) => l.trim());
  assert.equal(lignes.filter((l) => l === '40').length, 6);
  for (let n = 3; n <= 8; n += 1) assert.ok(!lignes.includes(String(n)), `numéro ${n} retiré`);
});

test('un nombre seul en bas de page qui ne suit pas la numérotation reste', () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({ page: i + 1, texte: `${corps(i)}\nTotal\n${[12, 7, 300, 45, 9, 18][i]}` }));
  const lignes = decouperDocument({ titre: 'N', pages }).flatMap((x) => x.contenu.split('\n')).map((l) => l.trim());
  for (const n of [12, 7, 300, 45, 9, 18]) assert.ok(lignes.includes(String(n)), `${n} gardé`);
});

test('formes de numéros de page reconnues : « Page 3 », « Page 3 sur 35 », « 3/12 », « - 3 - », « [3] »', () => {
  const formes = (n) => [`Page ${n}`, `${n}/12`, `- ${n} -`, `[${n}]`, `Page ${n} sur 35`][n % 5];
  const pages = Array.from({ length: 8 }, (_, i) => ({ page: i + 1, texte: `${formes(i + 1)}\n${corps(i)}` }));
  const tout = decouperDocument({ titre: 'N', pages }).map((x) => x.contenu).join('\n');
  assert.doesNotMatch(tout, /^(Page \d( sur 35)?|\d\/12|- \d -|\[\d\])$/m);
});

test('aucune perte hors bruit structurel : passages = texte des pages moins en-têtes, pieds et numéros', () => {
  const pages = Array.from({ length: 5 }, (_, i) => ({ page: i + 1, texte: `En-tête du document fourni\n${corps(i)}\n\n${phrase(`suite${i}_`, 40)}\n${i + 1}` }));
  const p = decouperDocument({ titre: 'N', pages });
  const attendu = pages.map((x) => x.texte.split('\n').slice(1, -1).join('\n')).join('');
  assert.equal(compact(p.map((x) => x.contenu).join('')), compact(attendu));
});
