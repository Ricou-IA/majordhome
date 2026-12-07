// node --test scripts/documents/mots-cles.test.mjs
// Cas repris de Frontend-Baikal supabase/functions/baikal-retrieval/search/keywords.test.ts (Arpet, Sprint 1), plus le métier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraireTermes, requeteMots } from '../../src/lib/documents/motsCles.js';

test('numéro d’article conservé, mots-outils écartés', () => {
  const t = extraireTermes("Que dit l'article 3.7 du CCAP CMP ?");
  assert.ok(t.includes('3.7'), `attendu 3.7 dans ${t}`);
  assert.ok(!t.includes('que') && !t.includes('dit'));
});

test('références légales L. 8221-3 à L. 8221-5', () => {
  const t = extraireTermes('Que disent les documents du marché sur les articles L. 8221-3 à L. 8221-5 ?');
  assert.ok(t.includes('8221-3'), `attendu 8221-3 dans ${t}`);
  assert.ok(t.includes('8221-5'));
});

test('normes multi-mots conservées comme phrase, sans doublon du numéro pointé', () => {
  assert.deepEqual(extraireTermes('Que dit la NF EN 1154 et le DTU 25.41 ?'), ['nf en 1154', 'dtu 25.41']);
});

test('numéro de lot conservé', () => {
  const t = extraireTermes("Qu'est-ce qu'il y a dans le 3.6 du CCTP du lot 06 ?");
  assert.ok(t.includes('3.6'));
  assert.ok(t.includes('lot 06'), `attendu 'lot 06' dans ${t}`);
});

test('question ordinaire : mots significatifs, accents conservés', () => {
  assert.deepEqual(extraireTermes('Où se trouve le terrain de pétanque ?'), ['terrain', 'pétanque']);
});

test('plafond de 8 termes, codes en premier', () => {
  const t = extraireTermes('article 2.3.9 pénalités retard chantier résidence Dunant Ecoles Lassalle Presbytère Cannas Faubourg');
  assert.equal(t.length, 8);
  assert.equal(t[0], '2.3.9');
});

test('« en » seul n’est pas une norme (préposition « en 2025 »)', () => {
  assert.deepEqual(extraireTermes('Les travaux ont débuté en 2025 sur le chantier'), ['travaux', 'débuté', 'chantier']);
});

test('question composée uniquement de mots-outils : aucun terme', () => {
  assert.deepEqual(extraireTermes('Quel est-il ?'), []);
  assert.deepEqual(extraireTermes(''), []);
  assert.deepEqual(extraireTermes(null), []);
});

test('extraireTermes : références et modèles du métier gardés entiers', () => {
  assert.deepEqual(extraireTermes('vitre réf 1251114300 cassée').slice(0, 1), ['1251114300']);
  assert.ok(extraireTermes('bougie AT610136A').includes('at610136a'));
  assert.ok(extraireTermes('référence P641974').includes('p641974'));
  assert.ok(extraireTermes('notice du Lodi 10').includes('lodi 10'));
  // appareil connu : l'appareil, sa documentation et l'intention d'achat ne sont pas des termes
  assert.ok(!extraireTermes('notice du Lodi 10', { appareilConnu: true }).includes('notice'));
  assert.deepEqual(extraireTermes('quelle pièce commander pour changer la vitre', { appareilConnu: true }), ['vitre']);
});

test('extraireTermes : mots courts du métier gardés (3 lettres), durée « après 10 minutes » sans faux modèle', () => {
  assert.ok(extraireTermes('quelle vis pour la trappe').includes('vis'));
  const t = extraireTermes("le poêle s'éteint après 10 minutes");
  assert.ok(!t.some((x) => /\d/.test(x)), `aucun terme chiffré attendu dans ${t}`);
  assert.ok(t.includes('éteint'));
});

test('requeteMots : chaque terme entre guillemets, joints par OR', () => {
  assert.equal(requeteMots(['1251114300', 'vitre']), '"1251114300" OR "vitre"');
  assert.equal(requeteMots(['3.7', 'nf en 1154', 'pétanque']), '"3.7" OR "nf en 1154" OR "pétanque"');
  assert.equal(requeteMots([]), '');
  assert.equal(requeteMots(['a"b']), '"ab"');
});

// ---- vocabulaire du métier (2026-12-04)
import { termesAvecSynonymes, SYNONYMES_METIER } from '../../src/lib/documents/motsCles.js';

test('« codes erreurs » appelle « alarme » (cas du guide des alarmes du LP9)', () => {
  const q = 'Donne moi la liste des codes erreurs';
  const t = termesAvecSynonymes(q, extraireTermes(q));
  assert.ok(t.includes('alarme'), `attendu alarme dans ${t}`);
  assert.ok(t.includes('erreurs'), 'le terme d’origine reste');
  assert.ok(!t.includes('erreur'), 'pas de doublon au pluriel près');
  assert.ok(requeteMots(t).includes('"alarme"'));
});

test('le déclencheur est lu dans la question, même quand c’est un mot vide (« panne »)', () => {
  const q = 'Mon poêle est en panne, que faire ?';
  assert.ok(!extraireTermes(q, { appareilConnu: true }).includes('panne'));
  const t = termesAvecSynonymes(q, extraireTermes(q, { appareilConnu: true }));
  assert.ok(t.includes('dépannage') && t.includes('inconvénient'), `attendu dépannage dans ${t}`);
});

test('accents et pluriels reconnus, termes d’origine d’abord, rien sans déclencheur', () => {
  const q = 'Les granules ne tombent plus dans le bruleur';
  const t = termesAvecSynonymes(q, extraireTermes(q));
  assert.deepEqual(t.slice(0, extraireTermes(q).length), extraireTermes(q));
  assert.ok(t.includes('pellet') && t.includes('creuset'), `attendu pellet et creuset dans ${t}`);
  const neutre = 'Quel diamètre de conduit ?';
  assert.deepEqual(termesAvecSynonymes(neutre, extraireTermes(neutre)), extraireTermes(neutre));
});

test('borné à 14 termes ; entrées vides tolérées', () => {
  const q = SYNONYMES_METIER.map((g) => g[0]).join(' ');
  assert.ok(termesAvecSynonymes(q, extraireTermes(q)).length <= 14);
  assert.deepEqual(termesAvecSynonymes(null, null), []);
});

// ---- mots vides par usage (R808, recette du 2026-12-07)
import { requeteDeLaQuestion, MOTS_VIDES_SAV } from '../../src/lib/documents/motsCles.js';

test('question de métier : « section », « foyer », « poêle », « norme », « fiche » portent le sens (R808)', () => {
  assert.deepEqual(extraireTermes("Quelle section pour l'amenée d'air d'un foyer ouvert ?"), ['section', 'amenée', 'air', 'foyer', 'ouvert']);
  assert.ok(extraireTermes("Qu'est-ce que je contrôle à la mise en service d'un poêle à granulés ?").includes('poêle'));
  assert.ok(extraireTermes('Que dit la norme sur le débouché ?').includes('norme'));
  assert.ok(extraireTermes("fiche d'autocontrôle poêle à granulés").includes('fiche'));
});

test('appareil connu : les mots de l’appareil sont jetés, les mots du métier restent', () => {
  assert.deepEqual(extraireTermes("Quelle section pour l'amenée d'air d'un foyer ouvert ?", { appareilConnu: true }), ['section', 'amenée', 'air', 'ouvert']);
  assert.deepEqual(requeteDeLaQuestion('Combien de ramonages par an pour ce poêle ?', { appareilConnu: true }).termes, ['ramonages']);
  assert.ok(MOTS_VIDES_SAV.includes('poele'), 'la fenêtre des pièces garde sa liste');
});

test('trait d’union : « doit-il » jeté (mots-outils), « wi-fi » gardé', () => {
  assert.deepEqual(extraireTermes('À quelle hauteur le conduit doit-il dépasser du toit ?'), ['hauteur', 'conduit', 'dépasser', 'toit']);
  assert.ok(extraireTermes('le wi-fi ne marche plus').includes('wi-fi'));
});

test('sigles de deux lettres en majuscules gardés (CO, DN), pas dans une question toute en capitales', () => {
  assert.ok(extraireTermes('Où placer un détecteur de CO dans la pièce du poêle ?').includes('co'));
  assert.ok(extraireTermes('quel DN pour un poêle de 8 kW').includes('dn'));
  assert.ok(!extraireTermes('le co du poêle').includes('co'), 'en minuscules, rien ne dit que c’est un sigle');
  assert.deepEqual(extraireTermes('QUEL DN POUR 8 KW'), []);
  assert.ok(!extraireTermes('LE poêle').includes('le'), 'un mot-outil en capitales n’est pas un sigle');
});

test('requeteDeLaQuestion : termes de la question, requête avec le vocabulaire du métier', () => {
  const r = requeteDeLaQuestion('codes erreur du Tiny');
  assert.deepEqual(r.termes, ['codes', 'erreur', 'tiny']);
  assert.match(r.requete, /"alarme"/);
});
