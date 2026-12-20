// node --test scripts/documents/decoupage.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decouperDocument, mentionsDeSource, segmentsDeLigne, cleSegment } from '../../src/lib/documents/decoupage.js';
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

// ─── Version 3 (R804) : mentions d'une source, sommaire → chemin de sections, bibliographie ──────────────────────
// Extraits fabriqués : aucun texte d'éditeur dans le dépôt.

test('version 4 déclarée', () => { assert.equal(DECOUPAGE.version, 4); });

test('segments d’une ligne : coupée aux collages (minuscule, chiffre ou ponctuation suivi de deux majuscules)', () => {
  assert.deepEqual(segmentsDeLigne('est illicite et constitue une contrefaçon.NF DTU 24.1 P1 (2020) : Travaux'),
    ['est illicite et constitue une contrefaçon.', 'NF DTU 24.1 P1 (2020) : Travaux']);
  assert.deepEqual(segmentsDeLigne('Indice : P51-201-1CTRE TAMPON1234567828/11/2026 12:24'), ['Indice : P51-201-1', 'CTRE TAMPON1234567828/11/2026 12:24']);
  assert.deepEqual(segmentsDeLigne('Selon le NF DTU 24.1, la PAC est posée.'), ['Selon le NF DTU 24.1, la PAC est posée.']);
  assert.equal(cleSegment('  CTRE  Tampon12345 28/11/2026 12:24 '), cleSegment('ctre tampon99 01/12/2025 09:05'));
});

const couverture = (titre, n) => [
  'Ce document est à usage exclusif', 'Société :', 'N° client :', 'Téléchargé le :',
  `Reproduction interdite sans accord.${titre}`, `Suite du titre ${n}CTRE TAMPON123456${n}/11/2026 12:2${n}`,
].join('\n');
const lettre = (n) => String.fromCharCode(97 + n);
const docSource = (n) => ({ pages: [
  { page: 1, texte: couverture(`TITRE DU DOCUMENT ${lettre(n)}`, n) },
  { page: 2, texte: `Corps propre au document ${lettre(n)}. ${phrase(`${lettre(n)}x`, 3)}` },
] });

test('mentions d’une source : segments des 3 premières pages répétés dans au moins 30 % des documents (10 au moins)', () => {
  const docs = Array.from({ length: 12 }, (_, n) => docSource(n));
  const m = mentionsDeSource(docs);
  assert.ok(m.includes(cleSegment('Société :')));
  assert.ok(m.includes(cleSegment('CTRE TAMPON1234560/11/2026 12:20')));
  assert.ok(m.includes(cleSegment('Reproduction interdite sans accord.')));
  assert.ok(!m.some((k) => k.includes('titre du document')));
  assert.ok(!m.some((k) => k.includes('corps propre')));
  assert.deepEqual(mentionsDeSource(docs.slice(0, 9)), [], 'moins de 10 documents : pas de mesure');
});

test('mentions retirées des 3 premières pages seulement, segment par segment ; une page vidée disparaît', () => {
  const docs = Array.from({ length: 12 }, (_, n) => docSource(n));
  const mentions = mentionsDeSource(docs);
  const pages = [
    { page: 1, texte: couverture('NF DTU 99.9 Travaux de fumisterie', 7) },
    { page: 2, texte: phrase('corps', 40) },
    { page: 5, texte: `Société :\n${phrase('loin', 40)}` },
  ];
  const tout = decouperDocument({ titre: 'N', pages }, { mentions }).map((x) => x.contenu).join('\n');
  assert.doesNotMatch(tout, /usage exclusif|N° client|Téléchargé|Reproduction interdite|TAMPON/);
  assert.match(tout, /NF DTU 99\.9 Travaux de fumisterie/);
  assert.match(tout, /^Société :$/m, 'au-delà de la page 3, rien n’est retiré');
  const sans = decouperDocument({ titre: 'N', pages }).map((x) => x.contenu).join('\n');
  assert.match(sans, /TAMPON/, 'sans mentions : rien de retiré');
  const vide = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: 'Société :\nN° client :' }, { page: 2, texte: phrase('b', 20) }] }, { mentions });
  assert.equal(vide[0].pageDebut, 2);
});

const pts = (n) => '.'.repeat(n);
const sommaire = [
  'Sommaire', 'Page',
  `Avant-propos${pts(30)}3`,
  `1 Domaine d'application${pts(20)}4`,
  `1.1 Généralités${pts(25)} 4`,
  `2 Références normatives${pts(18)}5`,
  `3 Conduits de fumée${pts(22)}6`,
  `3.1 Mise en oeuvre des conduits de fumée en situation`,
  `intérieure${pts(30)}6`,
  `3.1.2. Distance de sécurité${pts(12)}7`,
  `Bibliographie${pts(20)}8`,
].join('\n');

test('sommaire repéré (lignes à points de conduite, numéros croissants) : aucune passage, entrées gardées pour le chemin', () => {
  const pages = [
    { page: 2, texte: sommaire },
    { page: 3, texte: `Avant-propos\n${phrase('avp', 40)}` },
    { page: 4, texte: `1 Domaine d'application\n${phrase('dom', 10)}\n1.1 Généralités\n${phrase('gen', 40)}` },
    { page: 5, texte: `2 Références normatives\nNF EN 1443 Conduits de fumée — Exigences générales\nNF EN 1856-1 Conduits métalliques\n${phrase('refn', 30)}` },
    { page: 6, texte: `3 Conduits de fumée\n${phrase('cdf', 10)}\n3.1 Mise en oeuvre des conduits de fumée en situation intérieure\n${phrase('mo', 30)}` },
    { page: 7, texte: `3.1.2. Distance de sécurité\nLa distance de sécurité est de 16 cm. ${phrase('ds', 40)}` },
    { page: 8, texte: `Bibliographie\nOuvrage A, 2010\n${phrase('biblio', 30)}` },
  ];
  const p = decouperDocument({ titre: 'NF DTU X', pages });
  const tout = p.map((x) => x.contenu).join('\n');
  assert.doesNotMatch(tout, /points de conduite|\.{5,}/, 'la page de sommaire ne produit aucun passage');
  assert.ok(!p.some((x) => x.pageDebut === 2));
  const ds = p.find((x) => /16 cm/.test(x.contenu));
  assert.match(ds.contenuIndexe, /\[Chemin : 3 Conduits de fumée > 3\.1 Mise en oeuvre des conduits de fumée en situation intérieure > 3\.1\.2\. Distance de sécurité\]/);
  const gen = p.find((x) => /gen5 est/.test(x.contenu));
  assert.match(gen.contenuIndexe, /\[Chemin : 1 Domaine d'application > 1\.1 Généralités\]/);
  assert.match(p.find((x) => /cdf0 est/.test(x.contenu)).contenuIndexe, /\[Section : 3 Conduits de fumée\]/, 'un frère remplace la branche ; un seul niveau = section');
  // Références normatives et bibliographie : retirées des passages
  assert.doesNotMatch(tout, /NF EN 1443|refn0 est|Ouvrage A|biblio0 est/);
  assert.match(tout, /cdf0 est/, 'la section suivante revient');
});

test('sans sommaire : chemin tiré des titres numérotés ; titre non numéroté = section comme avant', () => {
  const pages = [
    { page: 1, texte: `1. Installation\n${phrase('i', 12)}\n1.2. Raccordement\n${phrase('r', 40)}` },
    { page: 2, texte: `ENTRETIEN ANNUEL\n${phrase('e', 40)}` },
  ];
  const p = decouperDocument({ titre: 'Notice', pages });
  assert.match(p.find((x) => /r5 est/.test(x.contenu)).contenuIndexe, /\[Chemin : 1\. Installation > 1\.2\. Raccordement\]/);
  // Un titre non numéroté est une feuille : il se range sous la branche numérotée en cours (choix assumé : dans un DTU,
  // c'est « NOTE 1 » sous « 1.1 Généralités »). Sans branche numérotée, il reste une section comme en version 2.
  assert.match(p.find((x) => /e5 est/.test(x.contenu)).contenuIndexe, /\[Chemin : 1\. Installation > 1\.2\. Raccordement > ENTRETIEN ANNUEL\]/);
  const notice = decouperDocument({ titre: 'Notice', pages: [{ page: 1, texte: `INSTALLATION\n${phrase('i', 40)}\nENTRETIEN ANNUEL\n${phrase('e', 40)}` }] });
  assert.match(notice.find((x) => /e5 est/.test(x.contenu)).contenuIndexe, /\[Section : ENTRETIEN ANNUEL\]/);
});

test('une page de valeurs qui finissent par des nombres n’est pas un sommaire (pas de points de conduite)', () => {
  const valeurs = Array.from({ length: 12 }, (_, i) => `Puissance nominale modèle ${i} ${i + 4}`).join('\n');
  const p = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: valeurs }] });
  assert.match(p.map((x) => x.contenu).join('\n'), /modèle 11 15/);
});

test('aucune perte hors bruit, mentions, sommaire et références : invariant de la version 3', () => {
  const pages = [
    { page: 2, texte: sommaire },
    { page: 3, texte: `Avant-propos\n${phrase('avp', 40)}` },
    { page: 6, texte: `3 Conduits de fumée\n${phrase('cdf', 60)}` },
  ];
  const p = decouperDocument({ titre: 'N', pages });
  assert.equal(compact(p.map((x) => x.contenu).join('')), compact(pages.slice(1).map((x) => x.texte).join('')));
});

test('un titre non numéroté hors sommaire (« NOTE 1 ») reste une feuille : il ne coupe pas une branche numérotée', () => {
  const pages = [
    { page: 4, texte: sommaire },
    { page: 6, texte: `3 Conduits de fumée
${phrase('cdf', 12)}
NOTE 1
${phrase('note', 12)}
3.1 Mise en oeuvre des conduits de fumée en situation intérieure
${phrase('mo', 40)}` },
  ];
  const p = decouperDocument({ titre: 'N', pages });
  assert.match(p.find((x) => /mo5 est/.test(x.contenu)).contenuIndexe, /\[Chemin : 3 Conduits de fumée > 3\.1 Mise en oeuvre/);
});

test('entrée du sommaire : même numéro exigé (« 3.7 chemisage » n’est pas le chapitre « 10 Chemisage »)', () => {
  const som = ['Sommaire', `1 Domaine${pts(20)}2`, `3 Définitions${pts(20)}3`, `9 Tubage${pts(20)}5`, `10 Chemisage${pts(20)}6`].join('\n');
  const pages = [
    { page: 1, texte: som },
    { page: 3, texte: `3 Définitions
${phrase('def', 12)}
3.7 chemisage
le chemisage est un procédé. ${phrase('ch', 30)}` },
  ];
  const p = decouperDocument({ titre: 'N', pages });
  assert.ok(p.every((x) => x.titreSection === '3 Définitions'), p.map((x) => x.titreSection).join(' | '));
});

test('une ligne en majuscules finie par une ponctuation (« AISI 316 L). ») n’est pas un titre', () => {
  const p = decouperDocument({ titre: 'N', pages: [{ page: 1, texte: `${phrase('a', 12)}
AISI 316 L).
${phrase('b', 40)}` }] });
  assert.ok(p.every((x) => x.titreSection === null));
});

test('collage « contrefaçon.Les » : coupé aussi après une ponctuation suivie d’une majuscule', () => {
  assert.deepEqual(segmentsDeLigne('constitue une contrefaçon.Les appareils de chauffage'), ['constitue une contrefaçon.', 'Les appareils de chauffage']);
  assert.deepEqual(segmentsDeLigne('Voir www.cstb.fr et le site.'), ['Voir www.cstb.fr et le site.']);
});

test('en-tête collé au numéro de page (« 16 « Règles … »NEUF ») : répété une fois ce numéro retiré, retiré', () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    page: i + 2,
    texte: [`${i + 1} « Règles de l’Art Programme 2012 »NEUF`, corps(i), corps(i + 30), corps(i + 40), 'Température 120 °C',
      `Hauteur ${i + 3} m`, corps(i + 50), corps(i + 60), corps(i + 20)].join('\n'),
  }));
  const tout = decouperDocument({ titre: 'N', pages }).map((x) => x.contenu).join('\n');
  assert.doesNotMatch(tout, /Règles de l’Art Programme/);
  assert.equal(tout.match(/Température 120 °C/g).length, 6, 'une ligne du milieu de page reste');
});

// ─── Version 4 (2026-12-20) : la bibliothèque est en français. Textes fabriqués. ────────────────────────────────────
const ESPAGNOL = 'Antes de encender la estufa, lea atentamente las instrucciones de este manual. La puerta debe permanecer '
  + 'cerrada durante el funcionamiento y la ceniza se retira cuando la cámara de combustión está fría. ';
const SUEDOIS = 'Läs bruksanvisningen noggrant innan kaminen tänds för första gången. Luckan ska vara stängd under drift '
  + 'och askan ska tömmas när kaminen är kall. ';
const ANGLAIS = 'Please read the user manual before lighting the stove for the first time. Keep the door closed during '
  + 'operation and remove the ashes regularly when the stove is cold. ';

test('version 4 : les pages étrangères d\'une notice française ne font aucun passage', () => {
  const pages = [
    { page: 2, texte: phrase('fr', 14) },
    { page: 3, texte: `${ESPAGNOL.repeat(3)}\n${SUEDOIS.repeat(3)}` },
    { page: 4, texte: phrase('suite', 14) },
  ];
  const p = decouperDocument({ titre: 'Notice (FR, ES, SV)', pages });
  assert.ok(p.length >= 2);
  assert.ok(p.every((x) => x.pageDebut !== 3 && x.pageFin !== 3), 'un passage couvre la page étrangère');
  assert.equal(compact(p.map((x) => x.contenu).join('')), compact(pages[0].texte + pages[2].texte));
});

test('version 4 : une notice sans page française garde toutes ses pages', () => {
  const pages = [{ page: 1, texte: ANGLAIS.repeat(5) }, { page: 2, texte: ANGLAIS.repeat(5) }];
  const p = decouperDocument({ titre: 'User manual', pages });
  assert.equal(compact(p.map((x) => x.contenu).join('')), compact(pages.map((x) => x.texte).join('')));
});
