// scripts/ia/lisibilite.test.mjs — lisibilité d'un document (src/lib/ia/lisibilite.js)
// node --test scripts/ia/lisibilite.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SEUIL_LISIBLE, SEUIL_DECALAGE, LONGUEUR_PAGE_VIDE, partMotsFrancais, decaler, choisirMethode,
  texteNaturel, pageEtrangere, PART_MINUSCULES_MIN, PART_VOYELLES_MIN, PART_VOYELLES_MAX, nettoyerTextePdf,
  partLettresEtrangeres, pagesFrancaises, PART_LETTRES_ETRANGERES_MIN, PART_OUTILS_FRANCAIS_PAGE,
  RAPPORT_OUTILS_ETRANGERS, PART_OUTILS_ETRANGERS_MIN,
} from '../../src/lib/ia/lisibilite.js';

test('nettoyerTextePdf : retire ce que la base refuse (caractère nul, contrôles, demi-substituts), garde le reste', () => {
  // un caractère nul dans un jsonb fait refuser toute l'écriture (22P05)
  assert.equal(nettoyerTextePdf('Vi\u0000tre\u0001 du po\u0008êle'), 'Vitre du poêle');
  // tabulations et sauts de ligne gardés ; retour chariot ramené au saut de ligne
  assert.equal(nettoyerTextePdf('a\tb\r\nc\rd\ne'), 'a\tb\nc\nd\ne');
  // demi-substitut isolé retiré, paire valide (émoji) gardée
  assert.equal(nettoyerTextePdf('x\uD83Dy'), 'xy');
  assert.equal(nettoyerTextePdf('x\uDE00y'), 'xy');
  assert.equal(nettoyerTextePdf('ok \uD83D\uDE00'), 'ok \uD83D\uDE00');
  // accents, ponctuation typographique et symboles d'une notice intacts
  assert.equal(nettoyerTextePdf('Dépression « 12 Pa » — Ø 80 mm, 230 V ~ 50 Hz, 85 °C'), 'Dépression « 12 Pa » — Ø 80 mm, 230 V ~ 50 Hz, 85 °C');
  assert.equal(nettoyerTextePdf(null), '');
  assert.equal(nettoyerTextePdf(undefined), '');
});

const notices = JSON.parse(readFileSync(new URL('./data/pages-notices.json', import.meta.url), 'utf8'));
const joint = (k) => notices[k].join(' ');

test('constantes', () => {
  assert.equal(SEUIL_LISIBLE, 0.08);
  assert.equal(SEUIL_DECALAGE, 0.15);
});

test('partMotsFrancais : Antaya lisible, Datura illisible', () => {
  assert.ok(partMotsFrancais(joint('antaya')) > 0.15);
  assert.ok(partMotsFrancais(joint('astana')) > 0.15);
  assert.equal(partMotsFrancais(joint('datura')), 0);
  assert.equal(partMotsFrancais(''), 0);
});

test('partMotsFrancais compte les lettres accentuées', () => {
  assert.equal(partMotsFrancais('très être où'), 1);
  assert.equal(partMotsFrancais('élément très xyz'), 1 / 3);
});

test('decaler : +31 sur 0x21–0x5F, le reste inchangé', () => {
  assert.equal(decaler('*OUSPEVDUJPO'), 'Introduction');
  assert.equal(decaler('*OUSPEVDUJPO/PVT'), 'Introduction Nous');
  assert.equal(decaler('é à ü\u00a0ab '), 'é à ü\u00a0ab ');
  assert.equal(decaler(' \n\t'), ' \n\t');
});

test('choisirMethode : Antaya → texte', () => {
  const r = choisirMethode(notices.antaya);
  assert.equal(r.methode, 'texte');
  assert.deepEqual(r.pages, notices.antaya);
  assert.equal(r.qualite.pagesVides, 0);
  assert.ok(r.qualite.part > SEUIL_LISIBLE);
});

// Mesure du 2026-11-28 sur l'extrait, page par page (texte brut → décalé) :
// datura 0 → 0,186 / 0,493 / 0,408 : trois pages décalées ; lodi10 0 → 0,089 / 0,507 / 0,404 :
// la page 1 reste sous SEUIL_DECALAGE (page à lire par l'image), les pages 2 et 3 sont décalées.
test('choisirMethode : Datura page par page → décalage', () => {
  const r = choisirMethode(notices.datura);
  assert.equal(r.methode, 'decalage');
  assert.deepEqual(r.pagesALire, []);
  assert.equal(r.qualite.pagesDecalees, 3);
  assert.equal(partMotsFrancais(joint('datura')), 0);
  assert.ok(r.pages.every((p) => p.length > 0));
});

test('choisirMethode : Lodi 10 page par page → page 1 à lire par l’image', () => {
  const r = choisirMethode(notices.lodi10);
  assert.equal(r.methode, 'lecture_image');
  assert.deepEqual(r.pagesALire, [1]);
  assert.equal(r.pages[0], '');
  assert.equal(r.qualite.pagesDecalees, 2);
  assert.equal(r.pages.length, 3);
  assert.ok(partMotsFrancais(r.pages[1]) >= SEUIL_DECALAGE);
});

test('choisirMethode : 1 page lisible + 49 vides → lecture_image, 49 pages à lire', () => {
  const r = choisirMethode([notices.antaya[0], ...Array(49).fill('')]);
  assert.equal(r.methode, 'lecture_image');
  assert.deepEqual(r.pagesALire, Array.from({ length: 49 }, (_, i) => i + 2));
  assert.equal(r.pages[0], notices.antaya[0]);
  assert.equal(r.pages.length, 50);
  assert.equal(r.qualite.pagesVides, 49);
});

test('choisirMethode : 1 lisible + 9 décalées → chaque page garde sa méthode', () => {
  const entree = [notices.antaya[0], ...Array(9).fill(notices.datura[1])];
  const r = choisirMethode(entree);
  assert.equal(r.methode, 'decalage');
  assert.equal(r.pages[0], notices.antaya[0]);
  assert.equal(r.pages[1], decaler(notices.datura[1]));
  assert.equal(r.qualite.pagesDecalees, 9);
  assert.deepEqual(r.pagesALire, []);
});

test('choisirMethode : une page lisible d’un document majoritairement décalé n’est pas décalée', () => {
  const entree = [...Array(9).fill(notices.datura[1]), notices.antaya[0]];
  const r = choisirMethode(entree);
  assert.equal(r.pages[9], notices.antaya[0]);
  assert.notEqual(r.pages[9], decaler(notices.antaya[0]));
});

test('choisirMethode : pages vides ou aucune page → lecture_image', () => {
  const r = choisirMethode(['', '  ', '']);
  assert.equal(r.methode, 'lecture_image');
  assert.equal(r.qualite.pagesVides, 3);
  assert.deepEqual(r.pagesALire, [1, 2, 3]);
  const v = choisirMethode([]);
  assert.equal(v.methode, 'lecture_image');
  assert.deepEqual(v.pages, []);
  assert.deepEqual(v.pagesALire, []);
});

test('LONGUEUR_PAGE_VIDE : une page plus courte est vide', () => {
  assert.equal(LONGUEUR_PAGE_VIDE, 20);
  assert.deepEqual(choisirMethode(['x'.repeat(LONGUEUR_PAGE_VIDE - 1)]).pagesALire, [1]);
});

// ── Pages en langue étrangère (notices multilingues) ──────────────────────────────────────────────────────────
const ANGLAIS = 'Installation and user guide. Please read the user manual before lighting the stove for the first time. '
  + 'Keep the door closed during operation and remove the ashes regularly when the stove is cold.';
const ANGLAIS_2 = 'Item number, item name, model. Door seal, glass seal and hinge are listed below with their references. '
  + 'Contact your dealer to order a spare part for this appliance.';
const ALLEMAND = 'Bitte lesen Sie die Bedienungsanleitung sorgfältig durch, bevor Sie den Ofen zum ersten Mal anzünden. '
  + 'Die Tür muss während des Betriebs geschlossen bleiben.';
const FRANCAIS = 'Avant la première utilisation, lisez la notice. La porte du poêle doit rester fermée pendant le fonctionnement. '
  + 'Le nettoyage de la vitre et du cendrier se fait appareil froid, avant chaque allumage, selon les instructions du fabricant.';

test('texteNaturel : anglais et allemand oui ; capitales, chiffres et pages décalées non', () => {
  assert.equal(texteNaturel(ANGLAIS), true);
  assert.equal(texteNaturel(ALLEMAND), true);
  assert.equal(texteNaturel(FRANCAIS), true);
  assert.equal(texteNaturel('FRANÇAIS NUOVA NOLA 7-10 - NUOVA LODI 7-10'), false);
  assert.equal(texteNaturel('12 345 678 / 90 -- 11 22'), false);
  assert.equal(texteNaturel(''), false);
  for (const k of ['datura', 'lodi10']) {
    for (const p of notices[k]) assert.equal(texteNaturel(p), false, `${k} : page décalée prise pour du texte naturel`);
  }
  assert.equal(PART_MINUSCULES_MIN, 0.6);
  assert.deepEqual([PART_VOYELLES_MIN, PART_VOYELLES_MAX], [0.25, 0.55]);
});

test('page anglaise dans une notice française : écartée, ni gardée ni lue par l\'image', () => {
  const r = choisirMethode([FRANCAIS, ANGLAIS, FRANCAIS, ANGLAIS_2]);
  assert.equal(r.methode, 'texte');
  assert.deepEqual(r.pagesALire, []);
  assert.deepEqual(r.pages, [FRANCAIS, '', FRANCAIS, '']);
  assert.equal(r.qualite.pagesEtrangeres, 2);
});

test('page anglaise dans une notice décalée : écartée aussi', () => {
  const r = choisirMethode([...notices.datura, ANGLAIS]);
  assert.equal(r.pages.at(-1), '');
  assert.equal(r.qualite.pagesEtrangeres, 1);
  assert.equal(r.qualite.pagesDecalees, 3);
  assert.ok(!r.pagesALire.includes(4));
});

test('notice entièrement anglaise : pages gardées en texte', () => {
  const r = choisirMethode([ANGLAIS, ANGLAIS_2]);
  assert.equal(r.methode, 'texte');
  assert.deepEqual(r.pages, [ANGLAIS, ANGLAIS_2]);
  assert.deepEqual(r.pagesALire, []);
  assert.equal(r.qualite.pagesEtrangeres, 0);
});

test('page décalée jamais prise pour une page étrangère', () => {
  for (const k of ['datura', 'lodi10']) {
    const r = choisirMethode(notices[k]);
    assert.equal(r.qualite.pagesEtrangeres, 0, k);
    assert.ok(r.pages.every((p, i) => p !== notices[k][i]), `${k} : texte brut d'une page décalée gardé`);
  }
});

const DESIGNATIONS = 'joint fibre 12 mm, bougie céramique, motoréducteur 2 tr/min, carte électronique, sonde fumées, '
  + 'pressostat, extracteur fumées, thermostat réarmement, joint fibre 8 mm, cordon céramique, grille inox';
const DESIGNATIONS_DE = 'joint de porte fibre, bougie de démarrage, sonde de fumées, carte de commande, grille de foyer, '
  + 'cordon de vitre, extracteur de fumées, motoréducteur de vis sans fin';

test('pageEtrangere : détection positive par les mots-outils étrangers', () => {
  assert.equal(pageEtrangere(ANGLAIS), true);
  assert.equal(pageEtrangere(ALLEMAND), true);
  assert.equal(pageEtrangere('Prima di accendere la stufa, leggere attentamente le istruzioni che sono nel manuale e non aprire mai la porta della camera di combustione.'), true);
  assert.equal(pageEtrangere(FRANCAIS), false);
  assert.equal(texteNaturel(DESIGNATIONS), true);
  assert.equal(pageEtrangere(DESIGNATIONS), false, 'désignations françaises sans mot-outil prises pour une page étrangère');
  assert.equal(pageEtrangere(DESIGNATIONS_DE), false, 'désignations françaises avec « de » prises pour une page étrangère');
});

// ── Bibliothèque en français (2026-12-20) : alphabet et mots-outils propres au français. Textes fabriqués. ─────────
const ESPAGNOL = 'Antes de encender la estufa, lea atentamente las instrucciones de este manual. La puerta debe permanecer '
  + 'cerrada durante el funcionamiento y la ceniza se retira cuando la cámara de combustión está fría.';
const PORTUGAIS = 'Antes de acender o fogão, leia atentamente as instruções deste manual. A porta deve permanecer fechada '
  + 'durante o funcionamento e a cinza é retirada quando o fogão está frio.';
const NEERLANDAIS = 'Lees de handleiding zorgvuldig voordat de kachel voor het eerst wordt aangestoken. De deur moet tijdens '
  + 'het gebruik gesloten blijven en de as moet worden verwijderd als de kachel koud is.';
const SUEDOIS = 'Läs bruksanvisningen noggrant innan kaminen tänds för första gången. Luckan ska vara stängd under drift '
  + 'och askan ska tömmas när kaminen är kall.';
const TCHEQUE = 'Před prvním zapálením kamen si pozorně přečtěte návod. Dvířka musí být během provozu zavřená a popel se '
  + 'vybírá, když jsou kamna studená.';
// Police décalée relue : les accents tombent sur d'autres lettres (Ï pour é, Ë pour à, Ò pour è, Ù pour ô).
const FRANCAIS_ACCENTS_FAUX = 'Le granulÏ de bois doit Òtre stockÏ Ë lhabri de lhhumiditÏ. ContrÙler la vitre avant chaque '
  + 'allumage et vider le cendrier lorsque lhappareil est froid, selon les instructions de la notice.';
// Légende française d'une figure montrant une plaque signalétique multilingue (DTA, page 34 de UJHZ-8, reproduite).
const LEGENDE_PLAQUE = 'Figure 15 – Exemple de plaque signalétique d\'un poêle à granulés. '
  + 'Apparecchio per il riscaldamento domestico alimentato a pellet di legno con circuito di combustione ermetico - '
  + 'Residential space heating appliance fired by wood pellet with airtight combustion circuit - '
  + 'Appareil de chauffage domestique alimenté au pellet de bois à circuit de combustion étanche. '
  + 'Les valeurs de la plaque sont celles mesurées lors des essais pour la puissance nominale et la puissance réduite.';
const FRANCAIS_SYMBOLES = 'Le conduit Ø 80 mm est raccordé au poêle par un té de purge ; l\'écart ΔT entre départ et retour '
  + 'reste inférieur à 20 K et la conductivité λ de l\'isolant est donnée par le fabricant pour chaque épaisseur.';

test('pageEtrangere : alphabet et mots-outils (espagnol, portugais, néerlandais, suédois, tchèque)', () => {
  for (const [nom, t] of Object.entries({ ESPAGNOL, PORTUGAIS, NEERLANDAIS, SUEDOIS, TCHEQUE })) {
    assert.equal(pageEtrangere(t), true, nom);
  }
  assert.equal(pageEtrangere(`${ESPAGNOL}\n${SUEDOIS}`), true, 'page à deux colonnes espagnol et suédois');
});

test('pageEtrangere : jamais une page française (accents mal décodés, plaque multilingue, symboles)', () => {
  assert.equal(texteNaturel(FRANCAIS_ACCENTS_FAUX), true);
  assert.equal(pageEtrangere(FRANCAIS_ACCENTS_FAUX), false, 'accents faux d\'une police décalée');
  assert.equal(pageEtrangere(LEGENDE_PLAQUE), false, 'page française montrant une plaque multilingue');
  assert.equal(pageEtrangere(FRANCAIS_SYMBOLES), false, 'Ø, Δ, λ d\'une page technique');
  assert.equal(pageEtrangere(FRANCAIS), false);
});

test('partLettresEtrangeres : lettres latines absentes du français seulement', () => {
  assert.equal(partLettresEtrangeres('élève à côté, œuvre, naïf, où, ça'), 0);
  assert.equal(partLettresEtrangeres('Ø 80, nº 3, ΔT, λ, µ'), 0);
  assert.ok(partLettresEtrangeres(SUEDOIS) >= PART_LETTRES_ETRANGERES_MIN);
  assert.ok(partLettresEtrangeres(TCHEQUE) >= PART_LETTRES_ETRANGERES_MIN);
  assert.ok(partLettresEtrangeres(FRANCAIS_ACCENTS_FAUX) < PART_LETTRES_ETRANGERES_MIN);
  assert.equal(partLettresEtrangeres(''), 0);
  assert.deepEqual([PART_LETTRES_ETRANGERES_MIN, PART_OUTILS_FRANCAIS_PAGE, RAPPORT_OUTILS_ETRANGERS, PART_OUTILS_ETRANGERS_MIN],
    [0.02, 0.25, 3, 0.08]);
});

test('pagesFrancaises : pages étrangères retirées si le document a une page française, sinon tout reste', () => {
  const p = (page, texte) => ({ page, texte });
  const notice = [p(1, 'NOTICE CLEMY'), p(2, FRANCAIS), p(3, `${ESPAGNOL}\n${SUEDOIS}`), p(4, LEGENDE_PLAQUE), p(5, TCHEQUE)];
  assert.deepEqual(pagesFrancaises(notice).map((x) => x.page), [1, 2, 4]);
  const anglaise = [p(1, 'USER MANUAL'), p(2, ANGLAIS), p(3, ANGLAIS_2)];
  assert.deepEqual(pagesFrancaises(anglaise), anglaise, 'notice sans page française : gardée entière');
  assert.deepEqual(pagesFrancaises([]), []);
});

test("page de désignations françaises en minuscules : reste à lire par l'image, pas écartée", () => {
  const r = choisirMethode([FRANCAIS, DESIGNATIONS]);
  assert.ok(partMotsFrancais(DESIGNATIONS) <= SEUIL_LISIBLE, 'la page de désignations doit échouer le lexique français');
  assert.deepEqual(r.pagesALire, [2]);
  assert.equal(r.qualite.pagesEtrangeres, 0);
});

// ---- Police décalée : TOUT est décalé de 31, chiffres et ponctuation compris (recette 2026-11-30, R402 : « au moins
// 2 fois par semaine » était rangé avec un caractère de contrôle à la place du 2, le modèle devinait le chiffre).
// `police` écrit un texte comme le rend la couche texte d'une telle police (les fins de ligne sont celles de l'extracteur).
const police = (texte) => [...texte].map((c) => (c === '\n' ? c : String.fromCodePoint(c.codePointAt(0) - 31))).join('');
/** Vrai si le texte porte un caractère de contrôle autre que tabulation et saut de ligne. @param {string} t */
const porteUnControle = (t) => [...t].some((c) => { const p = c.codePointAt(0); return (p < 32 && p !== 9 && p !== 10) || p === 127; });

test('decaler : chiffres et ponctuation, suites lues en base (notice Nuova Nola-Lodi, pages 12 et 43)', () => {
  assert.equal(decaler('\u0013\u0011\u0012\u0012\u0010\u0017\u0016\u0010'), '2011/65/');
  assert.equal(decaler('\u0015\u000f\u0012\u000f\u0014'), '4.1.3');
  assert.equal(decaler('DFMVJ\u000eDJ'), 'celui-ci');
  assert.equal(decaler('"55&/5*0/\u001b'), 'ATTENTION:');
  assert.equal(decaler('BV\u0001NPJOT\u0001\u0013\u0001GPJT'), 'au moins 2 fois');
});

test('decaler : toute la plage imprimable revient, sauf ce que l\'extracteur rend en espace', () => {
  const phrase = 'A effectuer au moins 2 fois par semaine : 6-12 Pa. 230 V = 50 Hz ; 85 % "max" ! <1> #2 $3 &4 0123456789';
  assert.equal(decaler(police(phrase)), phrase);
  // espace, saut de ligne, tabulation et retour chariot du texte extrait ne sont pas des signes de la police
  assert.equal(decaler(' \n\t\r'), ' \n\t\r');
});

test('choisirMethode : une page décalée garde ses chiffres et ses espaces, sans caractère de contrôle', () => {
  const page = police('Entretiens courants de type A\nA effectuer au moins 2 fois par semaine ou quotidiennement selon les conditions\n'
    + 'Nettoyer le cendrier et la vitre de la porte avant chaque allumage de votre appareil. Attention : danger.');
  const r = choisirMethode([`${page}\u0000`]);
  assert.equal(r.qualite.pagesDecalees, 1);
  assert.match(r.pages[0], /au moins 2 fois par semaine/);
  assert.match(r.pages[0], /Attention : danger\./);
  assert.equal(porteUnControle(r.pages[0]), false);
  assert.equal(porteUnControle(page), true);
});

test('choisirMethode : le texte retenu est nettoyé de ce que la base refuse, page lisible comprise', () => {
  const suite = ' Il doit être installé par un professionnel, selon la notice du fabricant et les règles de sécurité, avant sa première utilisation, et son conduit de fumée ramoné deux fois par an.';
  const r = choisirMethode([`Le poêle\u0000 est un appareil de chauffage au bois pour votre maison.${suite}\u0007`]);
  assert.equal(r.methode, 'texte');
  assert.equal(r.pages[0], `Le poêle est un appareil de chauffage au bois pour votre maison.${suite}`);
});

test('lirePdfTexte rend le texte BRUT : le nettoyage vient après le choix de la méthode (sinon chiffres et espaces d\'une police décalée sont retirés)', () => {
  const source = readFileSync(new URL('../../supabase/functions/_shared/ia.ts', import.meta.url), 'utf8');
  const corps = source.slice(source.indexOf('export async function lirePdfTexte'));
  assert.doesNotMatch(corps.slice(0, corps.indexOf('\n}')), /nettoyerTextePdf/);
});

// R802 : police qui perd des glyphes. Texte sain répété, puis la même chose abîmée comme dans les guides relevés
// (A → R, E → N, C et S perdus en tête de mot).
const SAIN = 'Appareils à granulés de bois. Sauf arrêté préfectoral, le ramonage du conduit est réalisé deux fois par an. '
  + 'Cette opération donne lieu à un certificat. Entretien annuel : Avis technique, Arrêté du 22 octobre, Application '
  + 'des Règles. Environnement et Exemple. Les Travaux de fumisterie suivent la Norme. ';
const abimer = (t) => t.replace(/\bA(?=\p{Ll})/gu, 'R').replace(/\bE(?=\p{Ll})/gu, 'N').replace(/\b[CS](?=\p{Ll})/gu, '');

test('texteAbime : les deux signes ensemble, sur tout le document', async () => {
  const { texteAbime, motsAttaqueImpossible, choisirMethode } = await import('../../src/lib/ia/lisibilite.js');
  const sain = Array.from({ length: 30 }, () => SAIN);
  const abime = sain.map(abimer);
  assert.equal(texteAbime(sain).abime, false);
  const r = texteAbime(abime);
  assert.equal(r.abime, true, JSON.stringify(r));
  assert.ok(r.pour1000 >= 100 && r.partPhrasesMinuscule >= 0.3);
  // variables d'une norme (« Wmax », « Tfumée ») : attaques impossibles, mais les phrases gardent leurs majuscules
  const formules = Array.from({ length: 30 }, () => 'La valeur Wmax dépend de Tfumée et de Pmini. Le tirage Pzmin reste positif. Voir Nseg et Zmax. ');
  assert.equal(texteAbime(formules).abime, false);
  // unités et sigles courts non jugés
  assert.deepEqual(motsAttaqueImpossible('Nm Rp NF DTU'), { mots: 0, impossibles: 0 });
  assert.deepEqual(motsAttaqueImpossible('Rppareils Nnvironnement Chaudière Pneumatique'), { mots: 4, impossibles: 2 });
  // trop court pour juger
  assert.equal(texteAbime([abimer(SAIN)]).abime, false);
  // choisirMethode : un document abîmé part en entier à la lecture par l'image
  const m = choisirMethode(abime);
  assert.equal(m.methode, 'lecture_image');
  assert.equal(m.pagesALire.length, 30);
  assert.equal(m.qualite.pagesAbimees, 30);
  assert.ok(m.pages.every((p) => p === ''));
  const s = choisirMethode(sain);
  assert.equal(s.methode, 'texte');
  assert.equal(s.qualite.pagesAbimees, 0);
});

// Page pauvre (2026-12-14, AFMA-1 p. 28 à 45) : 18 pages d'abaques en image, dont le seul texte extrait est l'en-tête
// courant, étaient gardées « lisibles » et jamais lues par l'image.
test('choisirMethode : une page qui ne porte que la ligne courante du document est lue par l\'image', async () => {
  const { choisirMethode, lignesCourantes, texteHorsLignesCourantes, LONGUEUR_PAGE_PAUVRE } = await import('../../src/lib/ia/lisibilite.js');
  const corps = 'Le conduit de fumée doit être dimensionné pour le poêle et la puissance de l\'appareil. '.repeat(5);
  const enTete = (n) => `${n} « Règles de l'Art Grenelle Environnement 2012 »`;
  const pages = [1, 2, 3, 4, 5, 6].map((n) => (n <= 3 ? `${enTete(n)}\n${corps}\n${['Généralités', 'Calcul du tirage', 'Choix du diamètre'][n - 1]}.` : enTete(n)));
  assert.ok(lignesCourantes(pages).size === 1);
  assert.equal(texteHorsLignesCourantes(pages[4], lignesCourantes(pages)), '');
  const r = choisirMethode(pages);
  assert.deepEqual(r.pagesALire, [4, 5, 6]);
  assert.equal(r.methode, 'lecture_image');
  assert.equal(r.qualite.pagesPauvres, 3);
  assert.deepEqual(r.pages.slice(3), ['', '', '']);
  assert.ok(r.pages[0].length > LONGUEUR_PAGE_PAUVRE);
});

test('choisirMethode : la seule légende d\'un tableau ou d\'une figure en image ne fait pas une page de texte', async () => {
  const { choisirMethode } = await import('../../src/lib/ia/lisibilite.js');
  const corps = 'Les spécifications des combustibles sont données pour les essais de l\'appareil de chauffage. '.repeat(4);
  const r = choisirMethode([`${corps}\nPage 1`, 'Tableau B.1 Spécifications des combustibles d\'essai\nPage 2', `${corps}\nPage 3`, `${corps}\nPage 4`]);
  assert.deepEqual(r.pagesALire, [2]);
  assert.equal(r.qualite.pagesPauvres, 1);
});

test('choisirMethode : une page étrangère courte reste écartée, jamais lue par l\'image', async () => {
  const { choisirMethode } = await import('../../src/lib/ia/lisibilite.js');
  const corps = 'Le poêle doit être installé par un professionnel selon la notice et les instructions du fabricant. '.repeat(4);
  const r = choisirMethode([corps, 'The appliance must be installed by a qualified person and it is not for children.', corps]);
  assert.deepEqual(r.pagesALire, []);
  assert.equal(r.qualite.pagesEtrangeres, 1);
});
