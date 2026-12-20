// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/ia/lisibilite.js — ne pas éditer.
// src/lib/ia/lisibilite.js — lisibilité d'un document PDF (module PUR, copié pour Deno par sync:tournee-engine).
// Aucun import. Mesure la part de mots français dans le texte extrait d'un PDF pour choisir la méthode de lecture.

/** Part minimale de mots français pour juger un texte extrait lisible tel quel. */
export const SEUIL_LISIBLE = 0.08;

/** Part minimale de mots français, après décalage, pour juger le texte décalé exploitable. */
export const SEUIL_DECALAGE = 0.15;

/** Longueur (après trim) en dessous de laquelle une page est comptée vide (et donc à lire par l'image). */
export const LONGUEUR_PAGE_VIDE = 20;

/** Longueur du texte PROPRE à une page (hors lignes courantes du document) en dessous de laquelle la page est pauvre :
 *  son contenu n'est pas du texte (abaque, tableau ou figure en image, dont seuls l'en-tête ou la légende s'extraient). */
export const LONGUEUR_PAGE_PAUVRE = 200;

/** Une ligne est courante (en-tête, pied de page) quand elle revient sur au moins cette part des pages, et sur 3 pages. */
export const PART_PAGES_LIGNE_COURANTE = 0.2;

/** Mots français fréquents et du métier (chauffage, entretien), en minuscules. */
const LEXIQUE = new Set((
  'le la les un une des du de et en au aux ce cet cette ces il elle on nous vous ils elles je tu ' +
  'est sont être avoir pas ne que qui quoi dont où ou mais donc car si ni par pour sur sous dans avec sans ' +
  'plus très tout tous toute toutes bien peut doit faut avant après lors chaque entre vers chez ' +
  'votre vos notre nos leur leurs son sa ses mon ma mes ' +
  'appareil poêle poele chaudière chaudiere foyer insert granulés granules bois combustible ' +
  'nettoyage nettoyer entretien ramonage cendrier cendres vitre porte brûleur bruleur conduit tuyau ' +
  'sortie allumage arrêt arret marche température temperature réglage reglage réglages ' +
  'installation utilisation notice instructions instruction sécurité securite danger attention ' +
  'important avertissement garantie fabricant fonctionnement ventilateur ventilation air ' +
  'chauffage chaleur puissance alimentation électrique electrique raccordement distance ' +
  'manuel mode emploi page chapitre introduction description caractéristiques techniques ' +
  'pièces pieces pièce piece remplacement remplacer vérifier verifier contrôle controle ' +
  'trémie tremie vis écran ecran touche touches afficher affichage message erreur panne ' +
  'peut être utilisé utiliser doit ne pas jamais toujours uniquement également aussi ' +
  'ainsi lorsque pendant selon cas afin veuillez merci ' +
  'ouvrir fermer allumer éteindre eteindre appuyer sélectionner selectionner'
).split(/\s+/));

const MOT = /[a-zàâçéèêëîïôûùüÿœ]+/gi;

/**
 * Part de mots français (présents dans un petit lexique) parmi les mots du texte.
 * Mots = suites de lettres, accentuées comprises, sans tenir compte de la casse.
 * @param {string} texte
 * @returns {number} entre 0 et 1 ; 0 si le texte ne contient aucun mot.
 */
export function partMotsFrancais(texte) {
  const mots = String(texte ?? '').toLowerCase().match(MOT);
  if (!mots || mots.length === 0) return 0;
  let connus = 0;
  for (const m of mots) if (LEXIQUE.has(m)) connus += 1;
  return connus / mots.length;
}

/** Espace, tabulation, saut de ligne, retour chariot : posés par l'extracteur entre les mots et les lignes, pas des signes de la police. */
const BLANCS_EXTRACTEUR = new Set([0x09, 0x0a, 0x0d, 0x20]);

/**
 * Corrige les polices décalées : ces polices rangent TOUT signe imprimable 31 points de code plus bas (0x01–0x5F pour
 * 0x20–0x7E). Les lettres tombent sur d'autres signes imprimables, mais l'espace (0x01), les chiffres (0x11–0x1A) et
 * la ponctuation (« . » 0x0F, « - » 0x0E, « / » 0x10, « : » 0x1B…) tombent sur des caractères de contrôle : ils
 * portent le texte et ne se nettoient qu'APRÈS le décalage (recette 2026-11-30, R402 : « au moins 2 fois par semaine »
 * rangé sans son 2). Tout autre caractère est conservé.
 * Limites connues : l'extracteur (pdf.js) rend en espace les signes de la police qui tombent sur un blanc — « ( », « ) »,
 * « , », « * », « + », « ? » sont perdus ; les accents restent faux (`Ï` pour `é`, `h` pour l'apostrophe).
 * @param {string} texte
 * @returns {string}
 */
export function decaler(texte) {
  let sortie = '';
  for (const c of String(texte ?? '')) {
    const p = /** @type {number} */ (c.codePointAt(0));
    sortie += p >= 0x01 && p <= 0x5f && !BLANCS_EXTRACTEUR.has(p) ? String.fromCodePoint(p + 31) : c;
  }
  return sortie;
}

/** Part minimale de minuscules parmi les lettres d'une page écrite dans une langue normale. */
export const PART_MINUSCULES_MIN = 0.6;

/** Bornes de la part de voyelles (a e i o u y, accentuées comprises) parmi les lettres d'une langue écrite normale. */
export const PART_VOYELLES_MIN = 0.25;
export const PART_VOYELLES_MAX = 0.55;

const LETTRE = /\p{L}/u;
const MINUSCULE = /\p{Ll}/u;
const VOYELLE = /[aeiouyàáâãäåèéêëìíîïòóôõöùúûüýÿœæ]/i;

/**
 * La page est-elle du texte d'une langue écrite normale (français ou non) ? Au moins `PART_MINUSCULES_MIN` des lettres
 * sont des minuscules et la part de voyelles parmi les lettres est entre `PART_VOYELLES_MIN` et `PART_VOYELLES_MAX`.
 * Mesuré le 2026-11-29 sur 8 notices extraites par unpdf : pages françaises 0,55–0,97 de minuscules et 0,39–0,50 de
 * voyelles ; pages anglaises d'une notice bilingue 0,71–0,96 et 0,32–0,42 ; pages à police décalée (texte brut)
 * 0,00–0,43 de minuscules. La part de minuscules sépare ; les voyelles écartent les suites de capitales ou de signes.
 * @param {string} page
 * @returns {boolean} faux si la page n'a aucune lettre
 */
export function texteNaturel(page) {
  let lettres = 0;
  let minuscules = 0;
  let voyelles = 0;
  for (const c of String(page ?? '')) {
    if (!LETTRE.test(c)) continue;
    lettres += 1;
    if (MINUSCULE.test(c)) minuscules += 1;
    if (VOYELLE.test(c)) voyelles += 1;
  }
  if (lettres === 0) return false;
  const partVoyelles = voyelles / lettres;
  return minuscules / lettres >= PART_MINUSCULES_MIN && partVoyelles >= PART_VOYELLES_MIN && partVoyelles <= PART_VOYELLES_MAX;
}

/** Mots-outils français (articles, prépositions, pronoms, auxiliaires) : ce qui tient une phrase, quel que soit le sujet. */
const OUTILS_FRANCAIS = new Set((
  'le la les un une des du de d l et en au aux à a ce cet cette ces il elle on nous vous ils elles qui que qu ' +
  'est sont être pas ne n dans pour sur sous avec par ou se s son sa ses leur leurs votre vos'
).split(/\s+/));

/**
 * Mots-outils anglais, allemands, italiens, espagnols, portugais, néerlandais, suédois, tchèques et polonais, sans ceux
 * qui s'écrivent aussi en français. Écartés aussi, parce qu'une page française les produit : « je », « te », « no »
 * (numéro), « os », « er » (de « 1er »), « av » (avenue), « pro », « na ».
 */
const OUTILS_ETRANGERS = new Set((
  'the and of to in is are for with on be this that it as by or from not your you at an if do does can should must ' +
  'der die das und ist nicht mit für von zu den dem ein eine einen auf sich im bei oder auch wird werden sie ' +
  'lo gli di del della delle dei che è e per con non sono nel nella alla dal questo ' +
  'el los las y para es al su sus una por con lo como más este esta debe puede cuando ' +
  'um uma do da dos das em não ao pelo pela ' +
  'het een van op dat niet met voor zijn aan wordt worden bij ook naar uit moet deze ' +
  'och att det som är på för med till inte om har eller ska vid från ' +
  'že při jako nebo aby jsou být není musí ' +
  'się nie jest jak przez oraz dla może należy'
).split(/\s+/).filter((m) => !OUTILS_FRANCAIS.has(m)));

/**
 * Mots-outils PROPRES au français : sans ceux qu'une langue voisine écrit aussi (« de, en » néerlandais et espagnol,
 * « la, le, il, un, se » italien et espagnol, « a, que » espagnol et portugais, « on » anglais…). Une page néerlandaise
 * compte autant de « de » qu'une page française ; elle n'a presque aucun « les, et, pour, dans, est ».
 */
const OUTILS_FRANCAIS_PROPRES = new Set([...OUTILS_FRANCAIS]
  .filter((m) => !['le', 'la', 'un', 'de', 'en', 'a', 'il', 'que', 'se', 'ne', 'on', 'son', 'sa', 's'].includes(m)));

/** Lettres de l'alphabet français (minuscules) : tout autre lettre latine signale une autre langue. */
const LETTRE_FRANCAISE = /[a-zàâæçéèêëîïôœùûüÿ]/;
const LATINE = /\p{Script=Latin}/u;
/** Signes latins d'une page française technique : diamètre, ordinaux (« nº », « 1ª »). */
const LATINES_ADMISES = new Set(['ø', 'ª', 'º']);

/**
 * Part, parmi les lettres d'un texte, des lettres latines absentes du français (á í ó ú ñ ã å ä ö č ř š ž ł ß…). Les
 * autres écritures (grec Δ λ Ω, cyrillique) ne comptent pas : une page française en cite. Mesuré le 2026-12-20 sur
 * 824 pages françaises (guides de l'éditeur, notices Invicta et autres marques) : 1,1 % au plus, accents mal décodés
 * des polices décalées compris ; pages espagnoles, suédoises, tchèques des notices Palazzetti : 4,3 à 9 %.
 * @param {string} texte
 * @returns {number} entre 0 et 1 ; 0 sans lettre
 */
export function partLettresEtrangeres(texte) {
  let lettres = 0;
  let etrangeres = 0;
  for (const c of String(texte ?? '')) {
    if (!LETTRE.test(c)) continue;
    lettres += 1;
    const m = c.toLowerCase();
    if (LATINE.test(c) && !LETTRE_FRANCAISE.test(m) && !LATINES_ADMISES.has(m)) etrangeres += 1;
  }
  return lettres ? etrangeres / lettres : 0;
}

/** Part de lettres étrangères au-delà de laquelle une page est d'une autre langue (si le français n'y domine pas). */
export const PART_LETTRES_ETRANGERES_MIN = 0.02;
/** Part de mots-outils français à partir de laquelle une page compte comme française, lettres étrangères ou non. */
export const PART_OUTILS_FRANCAIS_PAGE = 0.25;
/** Mots-outils étrangers : au moins tant de fois les mots-outils propres au français, et au moins cette part des mots. */
export const RAPPORT_OUTILS_ETRANGERS = 3;
export const PART_OUTILS_ETRANGERS_MIN = 0.08;

/** Part des mots d'un texte présents dans un ensemble. @param {string} texte @param {Set<string>} ensemble */
function partDans(texte, ensemble) {
  const mots = String(texte ?? '').toLowerCase().match(/\p{L}+/gu);
  if (!mots || mots.length === 0) return 0;
  let n = 0;
  for (const m of mots) if (ensemble.has(m)) n += 1;
  return n / mots.length;
}

/**
 * La page est-elle écrite dans une AUTRE langue que le français ? Détection positive, sur un texte d'une langue écrite
 * normale (`texteNaturel`), par l'un de deux signaux :
 * - l'alphabet : au moins `PART_LETTRES_ETRANGERES_MIN` de lettres absentes du français, sans que les mots-outils
 *   français atteignent `PART_OUTILS_FRANCAIS_PAGE` (espagnol, portugais, suédois, tchèque, polonais, allemand…) ;
 * - les mots-outils : au moins `RAPPORT_OUTILS_ETRANGERS` fois plus de mots-outils étrangers que de mots-outils
 *   propres au français, et au moins `PART_OUTILS_ETRANGERS_MIN` des mots (anglais, italien, néerlandais, qui
 *   s'écrivent sans lettre étrangère).
 * Mesures du 2026-12-20 (alerte « Disk IO », bibliothèque des modèles en français seulement, Eric) : l'ancienne règle
 * (« plus de mots-outils étrangers que français ») ne voyait AUCUNE page espagnole, suédoise ou tchèque des notices
 * Palazzetti (l'espagnol partage « de, la, que, en, se ») et prenait pour étrangère la page d'un DTA français montrant
 * une plaque signalétique multilingue (rapport 2,4 aux mots propres). Règle nouvelle : 0 page française écartée sur
 * 824, pages ES / SV / CS écartées.
 * Une page de désignations françaises en minuscules (« joint de porte ») n'est pas étrangère ; une page réellement
 * mélangée où le français pèse (couverture trilingue, légende commune) est gardée.
 * @param {string} page
 * @returns {boolean}
 */
export function pageEtrangere(page) {
  if (!texteNaturel(page)) return false;
  const francais = partDans(page, OUTILS_FRANCAIS);
  if (partLettresEtrangeres(page) >= PART_LETTRES_ETRANGERES_MIN && francais < PART_OUTILS_FRANCAIS_PAGE) return true;
  const etrangers = partDans(page, OUTILS_ETRANGERS);
  return etrangers >= PART_OUTILS_ETRANGERS_MIN
    && etrangers >= RAPPORT_OUTILS_ETRANGERS * partDans(page, OUTILS_FRANCAIS_PROPRES);
}

/**
 * Pages à garder pour la bibliothèque, qui est en français (Eric, 2026-12-20 : « les autres langues c'est inutile ») :
 * les pages étrangères (`pageEtrangere`) sont retirées dès que le document a au moins une page française (texte
 * naturel et non étranger). Un document sans aucune page française reste entier : rien ne le remplacerait.
 * @template {{ texte: string }} P
 * @param {P[]} pages
 * @returns {P[]}
 */
export function pagesFrancaises(pages) {
  const etrangeres = pages.map((p) => pageEtrangere(p.texte));
  const uneFrancaise = pages.some((p, i) => !etrangeres[i] && texteNaturel(p.texte));
  return uneFrancaise ? pages.filter((_, i) => !etrangeres[i]) : pages;
}

/** Forme d'une ligne pour la comparer d'une page à l'autre : les nombres d'une ligne de texte ne comptent pas (numéro de
 *  page, date) ; une ligne sans mot (valeurs d'un tableau) se compare telle quelle. */
function formeDeLigne(ligne) {
  const l = String(ligne ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return /\p{L}{3}/u.test(l) ? l.replace(/\d+/g, '#') : l;
}

/** Nombre de lignes, en haut et en bas d'une page, où se cherche une ligne courante (en-tête, pied de page). */
export const LIGNES_DE_BORD = 3;

/** Longueur au-delà de laquelle une ligne n'est jamais courante : un en-tête ou un pied de page tient en une ligne courte. */
export const LONGUEUR_MAX_LIGNE_COURANTE = 150;

/** Lignes non vides d'une page, avec leur forme et leur place (au bord ou non). @param {string} page */
function lignesDePage(page) {
  const lignes = String(page ?? '').split(/\r?\n|\r/).filter((l) => l.trim());
  return lignes.map((texte, i) => ({ texte, forme: formeDeLigne(texte), bord: texte.trim().length <= LONGUEUR_MAX_LIGNE_COURANTE && (i < LIGNES_DE_BORD || i >= lignes.length - LIGNES_DE_BORD) }));
}

/**
 * Lignes courantes d'un document (en-tête, pied de page) : celles qui reviennent, au numéro près, en haut ou en bas
 * (`LIGNES_DE_BORD`) d'au moins `PART_PAGES_LIGNE_COURANTE` des pages, et de 3 pages au moins.
 * @param {string[]} pages texte des pages
 * @returns {Set<string>} formes des lignes courantes
 */
export function lignesCourantes(pages) {
  const liste = Array.isArray(pages) ? pages : [];
  /** @type {Map<string, number>} */
  const vues = new Map();
  for (const page of liste) {
    const formes = new Set(lignesDePage(page).filter((l) => l.bord).map((l) => l.forme));
    for (const f of formes) vues.set(f, (vues.get(f) ?? 0) + 1);
  }
  const seuil = Math.max(3, Math.ceil(liste.length * PART_PAGES_LIGNE_COURANTE));
  return new Set([...vues].filter(([, n]) => n >= seuil).map(([f]) => f));
}

/**
 * Texte propre à une page : ses lignes, sans les lignes courantes du document qu'elle porte en haut ou en bas.
 * @param {string} page
 * @param {Set<string>} courantes résultat de `lignesCourantes`
 * @returns {string}
 */
export function texteHorsLignesCourantes(page, courantes) {
  return lignesDePage(page).filter((l) => !(l.bord && courantes.has(l.forme))).map((l) => l.texte).join('\n').trim();
}

/**
 * Choisit, page par page, comment lire un document d'après le texte extrait de ses pages.
 * Pour chaque page : vide (moins de `LONGUEUR_PAGE_VIDE` caractères) → à lire par l'image ;
 * **page pauvre** (page française, brute ou décalée, dont le texte propre — hors lignes courantes du document — fait
 * moins de `LONGUEUR_PAGE_PAUVRE` caractères) → à lire par l'image : son contenu est une image (abaque, tableau,
 * figure) dont seuls l'en-tête ou la légende s'extraient (AFMA-1 p. 28 à 45, 2026-12-14) ;
 * sinon texte brut si sa part de mots français dépasse `SEUIL_LISIBLE` ; sinon texte décalé
 * si sa part décalée atteint `SEUIL_DECALAGE` (décalage gardé pour cette page seulement) ;
 * sinon, si `pageEtrangere`, **page étrangère** (notice multilingue) : écartée ('', ni gardée ni lue par l'image,
 * comptée dans `qualite.pagesEtrangeres`) dès que le document a au moins une page française, brute ou décalée ;
 * gardée telle quelle en texte si le document n'a AUCUNE page française ;
 * sinon à lire par l'image. Une page vide d'un PDF peut être une image : elle est donc à lire aussi.
 * Une page décalée n'est jamais prise pour une page étrangère : le décalage est essayé avant, et le texte brut d'une
 * police décalée n'est pas `texteNaturel`. Une page en minuscules mais française (désignations) reste à lire par l'image.
 * `methode` : `lecture_image` dès qu'une page est à lire ; sinon `decalage` si une page est décalée ; sinon `texte`.
 * Entrée vide : `lecture_image` sans aucune page à lire — rien à lire, l'appelant la traite comme un échec définitif.
 * Le texte RETENU est nettoyé ici (`nettoyerTextePdf`), après le décalage : l'entrée doit être le texte BRUT de
 * l'extracteur, caractères de contrôle compris (ce sont l'espace, les chiffres et la ponctuation d'une police décalée).
 * @param {string[]} pages texte extrait BRUT, une entrée par page
 * @returns {{ methode: 'texte' | 'decalage' | 'lecture_image', pages: string[], pagesALire: number[], qualite: { part: number, pagesVides: number, pagesDecalees: number, pagesEtrangeres: number, pagesPauvres: number, pagesAbimees: number, pagesALire: number } }}
 *   `pages` : texte retenu par page ('' si vide, écartée ou à lire par l'image), même longueur que l'entrée ;
 *   `pagesALire` : numéros de page (à partir de 1) à transcrire par l'image ;
 *   `qualite.part` : part moyenne de mots français des pages retenues (0 si aucune) ;
 *   `qualite.pagesEtrangeres` : pages étrangères ÉCARTÉES (0 quand elles sont gardées faute de page française).
 *   `qualite.pagesPauvres` : pages françaises renvoyées à la lecture par l'image faute de texte propre.
 *   `qualite.pagesAbimees` : pages de texte renvoyées à la lecture par l'image parce que le document est abîmé
 *   (`texteAbime`, R802).
 */
export function choisirMethode(pages) {
  const liste = Array.isArray(pages) ? pages.map((p) => String(p ?? '')) : [];
  const retenues = [];
  const pagesALire = [];
  /** @type {Array<{ i: number, brut: string, part: number }>} */
  const etrangeres = [];
  let pagesVides = 0;
  let pagesDecalees = 0;
  let pagesPauvres = 0;
  const courantes = lignesCourantes(liste);
  const pauvre = (brut) => texteHorsLignesCourantes(brut, courantes).length < LONGUEUR_PAGE_PAUVRE;
  const lireLaPauvre = (i) => { pagesPauvres += 1; pagesALire.push(i + 1); retenues.push(''); };
  let sommePart = 0;
  let nbRetenues = 0;
  liste.forEach((brut, i) => {
    if (brut.trim().length < LONGUEUR_PAGE_VIDE) {
      pagesVides += 1; pagesALire.push(i + 1); retenues.push(''); return;
    }
    const part = partMotsFrancais(brut);
    if (part > SEUIL_LISIBLE) {
      if (pauvre(brut)) { lireLaPauvre(i); return; }
      retenues.push(nettoyerTextePdf(brut)); sommePart += part; nbRetenues += 1; return;
    }
    const decalee = decaler(brut);
    const partDecalee = partMotsFrancais(decalee);
    if (partDecalee >= SEUIL_DECALAGE) {
      if (pauvre(brut)) { lireLaPauvre(i); return; }
      retenues.push(nettoyerTextePdf(decalee)); pagesDecalees += 1; sommePart += partDecalee; nbRetenues += 1; return;
    }
    if (pageEtrangere(brut)) { etrangeres.push({ i, brut, part }); retenues.push(''); return; }
    pagesALire.push(i + 1); retenues.push('');
  });
  // nbRetenues ne compte ici que des pages françaises (brutes ou décalées)
  let pagesEtrangeres = 0;
  if (nbRetenues > 0) pagesEtrangeres = etrangeres.length;
  else for (const e of etrangeres) { retenues[e.i] = nettoyerTextePdf(e.brut); sommePart += e.part; nbRetenues += 1; }
  // Police qui perd des glyphes (R802) : tout le document est à lire par l'image, le texte extrait est faux partout.
  let pagesAbimees = 0;
  if (texteAbime(liste).abime) {
    retenues.forEach((t, i) => {
      if (t) { retenues[i] = ''; pagesALire.push(i + 1); pagesAbimees += 1; }
    });
    pagesALire.sort((x, y) => x - y);
    sommePart = 0; nbRetenues = 0;
  }
  let methode = 'texte';
  if (liste.length === 0 || pagesALire.length > 0) methode = 'lecture_image';
  else if (pagesDecalees > 0) methode = 'decalage';
  return {
    methode,
    pages: retenues,
    pagesALire,
    qualite: {
      part: nbRetenues ? sommePart / nbRetenues : 0, pagesVides, pagesDecalees, pagesEtrangeres, pagesPauvres, pagesAbimees, pagesALire: pagesALire.length,
    },
  };
}

/**
 * Débuts de mot qu'une majuscule suivie d'une consonne peut former en français (et dans les noms propres courants) :
 * « Bl », « Ch », « Pn », « Sc », « Tr »… Une majuscule consonne suivie d'une autre consonne hors de cette liste
 * (« Rppareils », « Nnvironnement », « Rrt ») trahit une police dont des glyphes ne sont pas reconnus : la lettre a été
 * remplacée par une autre. Règle de l'orthographe, jamais une liste de mots.
 */
const ATTAQUES_CONSONNES = new Set(('bl br ch cl cr cz dj dr fl fr gh gl gn gr kh kl kr ll mc mn ph pl pn pr ps pt rh '
  + 'sc sh sk sl sm sn sp sq st sv sw sz th tr ts vl vr wh wr zw').split(' '));

/** Nombre minimal de lettres d'un mot jugé : les unités et sigles courts (« Nm », « Rp ») n'en sont pas. */
export const LONGUEUR_MOT_JUGE = 4;

/**
 * Mots dont l'attaque est impossible (texte abîmé par des glyphes non reconnus, R802), comptés dans un texte.
 * Seuls les mots d'au moins LONGUEUR_MOT_JUGE lettres, majuscule puis minuscules, sont jugés.
 * @param {string|null|undefined} texte
 * @returns {{ mots: number, impossibles: number }}
 */
export function motsAttaqueImpossible(texte) {
  const liste = String(texte ?? '').match(/\p{Lu}\p{Ll}+/gu) ?? [];
  let mots = 0;
  let impossibles = 0;
  for (const m of liste) {
    if ([...m].length < LONGUEUR_MOT_JUGE) continue;
    mots += 1;
    const a = m.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const voyelle = /[aeiouy]/;
    if (voyelle.test(a[0]) || voyelle.test(a[1])) continue;
    if (!ATTAQUES_CONSONNES.has(a.slice(0, 2))) impossibles += 1;
  }
  return { mots, impossibles };
}

/** Attaques impossibles pour 1 000 mots jugés au-delà desquelles un document est abîmé (mesuré : 147 à 292 dans les
 *  quatre guides abîmés, 89 au plus ailleurs — variables des normes, « Wmax », « Tfumée »). */
export const SEUIL_ATTAQUES_IMPOSSIBLES = 100;
/** Part des phrases qui commencent par une minuscule (« ette opération » : la majuscule a disparu) au-delà de laquelle
 *  un document est abîmé (mesuré : 48 à 56 % dans les guides abîmés, 14 % au plus ailleurs). */
export const SEUIL_PHRASES_MINUSCULE = 0.3;

/**
 * Document dont la police perd des glyphes (R802) : des majuscules sont remplacées par une autre lettre (« Rppareils »,
 * « Nnvironnement ») ou perdues (« ette opération »). Les deux signes ensemble, sur tout le document : la police est
 * la même d'une page à l'autre, une page sans majuscule touchée n'en est pas moins abîmée. Un document trop court pour
 * être jugé ne l'est pas.
 * @param {string[]} pages texte BRUT des pages
 * @returns {{ abime: boolean, pour1000: number, partPhrasesMinuscule: number }}
 */
export function texteAbime(pages) {
  const texte = (Array.isArray(pages) ? pages : []).map((p) => String(p ?? '')).join('\n');
  const { mots, impossibles } = motsAttaqueImpossible(texte);
  const debuts = texte.match(/[.!?]\s+\p{L}/gu) ?? [];
  const minuscules = debuts.filter((s) => /\p{Ll}$/u.test(s)).length;
  const pour1000 = mots ? (1000 * impossibles) / mots : 0;
  const partPhrasesMinuscule = debuts.length ? minuscules / debuts.length : 0;
  const jugeable = mots >= 200 && debuts.length >= 20;
  return {
    abime: jugeable && pour1000 >= SEUIL_ATTAQUES_IMPOSSIBLES && partPhrasesMinuscule >= SEUIL_PHRASES_MINUSCULE,
    pour1000: Math.round(pour1000 * 10) / 10,
    partPhrasesMinuscule: Math.round(partPhrasesMinuscule * 1000) / 1000,
  };
}

/**
 * Texte d'une page de PDF débarrassé de ce que la base refuse ou abîme : caractère nul (une écriture jsonb qui en
 * porte un est refusée en entier, 22P05), caractères de contrôle (tabulation et saut de ligne gardés), demi-substituts
 * isolés. Un retour chariot devient un saut de ligne. Rien d'autre n'est touché (accents, symboles, émojis).
 * Appelé par choisirMethode sur le texte RETENU, jamais sur le texte brut d'un PDF (il en retirerait l'espace, les
 * chiffres et la ponctuation d'une police décalée).
 * @param {string|null|undefined} texte
 * @returns {string}
 */
export function nettoyerTextePdf(texte) {
  const s = String(texte ?? '').replace(/\r\n?/g, '\n');
  let propre = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 9 || c === 10) { propre += s[i]; continue; }
    if (c < 32 || c === 127) continue;
    if (c >= 0xd800 && c <= 0xdbff) {
      const suivant = s.charCodeAt(i + 1);
      if (suivant >= 0xdc00 && suivant <= 0xdfff) { propre += s[i] + s[i + 1]; i += 1; }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    propre += s[i];
  }
  return propre;
}
