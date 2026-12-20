// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/decoupage.js — ne pas éditer.
// src/lib/documents/decoupage.js — découpage d'un document en passages (module PUR, copié pour Deno).
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md § 5.4. Règle FIXE (pas de modèle) : le texte
// vérifié de `document_textes` est découpé par page, puis par paragraphes, en ouvrant une section aux titres.
// Invariant testé : le contenu des passages, mis bout à bout, est le texte des pages moins le bruit structurel (en-têtes
// et pieds répétés, numéros de page — version 2, voir « Bruit structurel »), moins, en version 3, les mentions de la
// source, les pages de sommaire et les sections de références (voir « Version 3 »), moins, en version 4, les pages en
// langue étrangère d'un document qui a des pages françaises (`pagesFrancaises`, la bibliothèque est en français) ;
// rien d'autre n'est perdu ni réécrit (seuls les blancs entre deux morceaux changent). Changer une règle = incrémenter
// DECOUPAGE.version.
import { DECOUPAGE } from './reglages.js';
import { pagesFrancaises } from '../ia/lisibilite.js';

/** Taille au plus d'un morceau non tableau : un reste sous le minimum + un morceau tient toujours dans le maximum. */
const MORCEAU_MAX = DECOUPAGE.cible_max - DECOUPAGE.minimum - 2;
const TITRE_MAX = 80;

const estLigneTableau = (ligne) => ligne.includes('|');

/** Titre numéroté (« 3.2 Remplacement », « 1. Installation », « 1.1.2. Ouvrages ») ou ligne courte tout en majuscules. */
function estTitre(ligne) {
  const l = ligne.trim();
  if (l.length < 3 || l.length > TITRE_MAX || estLigneTableau(l)) return false;
  if (/^(?:\d{1,2}(?:\.\d{1,2}){1,3}\.?|\d{1,2}\.)\s+\p{Lu}/u.test(l) && !/[.;,]$/.test(l)) return true;
  const lettres = l.match(/\p{L}/gu) || [];
  return lettres.length >= 4 && !/\p{Ll}/u.test(l) && /\p{L}{3}/u.test(l) && !/[.;,)]$/.test(l);
}

/** Lignes courtes répétées de page en page (en-têtes et pieds : « FRANÇAIS », « INVICTA ») : jamais des titres. */
function lignesRepetees(pages) {
  const compte = new Map();
  for (const p of pages) {
    const vues = new Set(p.texte.split('\n').map((l) => l.trim()).filter((l) => l && l.length <= TITRE_MAX));
    for (const l of vues) compte.set(l, (compte.get(l) || 0) + 1);
  }
  const seuil = Math.max(3, Math.ceil(pages.length * 0.3));
  return new Set([...compte].filter(([, n]) => n >= seuil).map(([l]) => l));
}

// ─── Bruit structurel (version 2) ───────────────────────────────────────────────────────────────────────────────
// Reprise du nœud « 3.5g Clean Document » d'Arpet (« ne jamais supprimer de contenu, seulement du bruit structurel »),
// adaptée à un texte lu ligne à ligne (une cellule de tableau = une ligne) : seules les lignes de la ZONE (les
// ZONE_LIGNES premières et dernières lignes non vides d'une page) peuvent être retirées, et seulement si ce sont
//   - un en-tête ou un pied répété : même ligne (casse et blancs ignorés) dans la zone d'au moins la moitié des pages ;
//   - un numéro de page : nombre seul ou forme « Page 3 », « Page 3 sur 35 », « 3/12 », « - 3 - », « [3] » dont l'écart avec le numéro de
//     page du PDF est le même sur au moins la moitié des pages (une cote de tableau ne suit jamais cette progression).
// Ni sommaire, ni section courte, ni ligne recollée : le reste du texte n'est pas touché.
const ZONE_LIGNES = 3;
const PART_PAGES = 0.5;
const NUMERO_PAGE = [/^(\d{1,4})$/, /^page\s+(\d{1,4})(?:\s*(?:\/|sur|of)\s*\d{1,4})?$/i, /^(\d{1,4})\s*(?:\/|sur)\s*\d{1,4}$/, /^[-–—]\s*(\d{1,4})\s*[-–—]$/, /^\[\s*(\d{1,4})\s*\]$/];

const normaliserLigne = (l) => l.trim().toLowerCase().replace(/\s+/g, ' ');
/** Ligne sans le numéro de page collé en tête ou en fin (« 16 « Règles … »NEUF » → « « Règles … »NEUF »), null sans lui. */
const sansNumeroColle = (n) => {
  const r = n.replace(/^\d{1,4}\s*/, '').replace(/\s*\d{1,4}$/, '');
  return r !== n && r.length >= 5 ? r : null;
};
function numeroDePage(ligne) {
  for (const motif of NUMERO_PAGE) { const m = motif.exec(ligne.trim()); if (m) return Number(m[1]); }
  return null;
}

/**
 * Lignes à retirer de chaque page (indices dans `texte.split('\n')`, parallèle à `pages`) et, à part, le texte des
 * en-têtes et pieds répétés (première écriture rencontrée) : retirés du contenu, ils restent dans l'en-tête de contexte
 * (« [En-tête : …] ») — sur une notice intitulée « Notice », le titre courant est le seul endroit qui nomme l'appareil.
 */
function bruitStructurel(pages) {
  const lignes = pages.map((p) => p.texte.split('\n'));
  const zones = lignes.map((ls) => {
    const pleines = ls.map((l, i) => (l.trim() ? i : -1)).filter((i) => i >= 0);
    return [...new Set([...pleines.slice(0, ZONE_LIGNES), ...pleines.slice(-ZONE_LIGNES)])];
  });
  const seuil = Math.max(3, Math.ceil(pages.length * PART_PAGES));
  const repetitions = new Map();
  const masquees = new Map();
  const ecarts = new Map();
  zones.forEach((zone, k) => {
    const vues = new Set();
    const vuesMasquees = new Set();
    const ecartsVus = new Set();
    for (const i of zone) {
      const n = normaliserLigne(lignes[k][i]);
      if (n.length >= 5) vues.add(n);
      const r = sansNumeroColle(n);
      if (r) vuesMasquees.add(r);
      const num = numeroDePage(lignes[k][i]);
      if (num != null) ecartsVus.add(num - pages[k].page);
    }
    for (const v of vues) repetitions.set(v, (repetitions.get(v) || 0) + 1);
    for (const v of vuesMasquees) masquees.set(v, (masquees.get(v) || 0) + 1);
    for (const e of ecartsVus) ecarts.set(e, (ecarts.get(e) || 0) + 1);
  });
  const repetees = new Set([...repetitions].filter(([, n]) => n >= seuil).map(([l]) => l));
  // Version 3 : en-tête collé au numéro de page (« 16 « Règles … »NEUF ») — répété une fois ce numéro retiré (seulement en
  // tête ou en fin de ligne). Retiré sans aller dans l'en-tête de contexte.
  const repeteesMasquees = new Set([...masquees].filter(([, n]) => n >= seuil).map(([l]) => l));
  const ecartsRetenus = new Set([...ecarts].filter(([, n]) => n >= seuil).map(([e]) => e));
  const entetes = new Map();
  const retirer = zones.map((zone, k) => new Set(zone.filter((i) => {
    const n = normaliserLigne(lignes[k][i]);
    if (repetees.has(n)) { if (!entetes.has(n)) entetes.set(n, lignes[k][i].trim()); return true; }
    const r = sansNumeroColle(n);
    if (r && repeteesMasquees.has(r)) return true;
    const num = numeroDePage(lignes[k][i]);
    return num != null && ecartsRetenus.has(num - pages[k].page);
  })));
  return { retirer, entetes: [...entetes.values()] };
}

/** Pages sans leur bruit structurel (une page réduite à rien disparaît) et en-têtes retirés. */
function sansBruit(pages) {
  const { retirer, entetes } = bruitStructurel(pages);
  return {
    pages: pages
      .map((p, k) => ({ page: p.page, texte: p.texte.split('\n').filter((_, i) => !retirer[k].has(i)).join('\n') }))
      .filter((p) => p.texte.trim()),
    entetes,
  };
}

// ─── Version 3 (R804) ────────────────────────────────────────────────────────────────────────────────────────────
// Mentions d'une source : un distributeur ajoute à chaque document les mêmes lignes (page de téléchargement avec un
// tampon d'abonné, avant-propos commun des avis techniques). Mesurées PAR RÉPÉTITION sur les premières pages des
// documents d'une même source (`mentionsDeSource`, calculé une fois par source et rangé en base), elles sont retirées
// des premières pages, segment par segment : le texte extrait colle parfois la mention au titre (« contrefaçon.NF DTU »).
// Les chiffres sont masqués pour comparer (date et heure du tampon changent d'un document à l'autre).
const PAGES_MENTIONS = 3;
const PART_MENTIONS = 0.3;
const MINIMUM_DOCUMENTS = 10;
const SEGMENT_MIN = 5;
const COLLAGE = /(?<=[\p{Ll}\p{N}.;:!?)»\]])(?=\p{Lu}{2})|(?<=[.;!?])(?=\p{Lu})/u;

/** Morceaux d'une ligne coupée là où l'extraction a collé deux blocs (minuscule, chiffre ou ponctuation + deux majuscules). */
export function segmentsDeLigne(ligne) {
  return String(ligne ?? '').split(COLLAGE).filter((x) => x.length);
}

/** Clé de comparaison d'un segment : blancs réduits, minuscules, chiffres masqués. */
export const cleSegment = (segment) => String(segment ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\d+/g, '#');

/**
 * Mentions d'une source : clés des segments présents dans les premières pages d'au moins 30 % des documents (10 au
 * moins). Moins de 10 documents : aucune mesure, rien ne sera retiré.
 * @param {Array<{ pages?: Array<{ page: number, texte: string }> }>} documents
 * @returns {string[]}
 */
export function mentionsDeSource(documents) {
  const docs = (Array.isArray(documents) ? documents : []).filter((d) => Array.isArray(d?.pages));
  if (docs.length < MINIMUM_DOCUMENTS) return [];
  const compte = new Map();
  for (const d of docs) {
    const vues = new Set();
    for (const p of d.pages) {
      if (!(p?.page <= PAGES_MENTIONS) || typeof p.texte !== 'string') continue;
      for (const ligne of p.texte.split('\n')) for (const seg of segmentsDeLigne(ligne)) {
        const cle = cleSegment(seg);
        if (cle.length >= SEGMENT_MIN) vues.add(cle);
      }
    }
    for (const v of vues) compte.set(v, (compte.get(v) || 0) + 1);
  }
  const seuil = Math.ceil(docs.length * PART_MENTIONS);
  return [...compte].filter(([, n]) => n >= seuil).map(([cle]) => cle).sort();
}

/** Premières pages sans les mentions de la source (une ligne vidée disparaît). */
function sansMentions(pages, mentions) {
  const ensemble = new Set(Array.isArray(mentions) ? mentions : []);
  if (!ensemble.size) return pages;
  return pages.map((p) => {
    if (p.page > PAGES_MENTIONS) return p;
    const lignes = [];
    for (const ligne of p.texte.split('\n')) {
      if (!ligne.trim()) { lignes.push(ligne); continue; }
      const gardes = segmentsDeLigne(ligne).filter((seg) => !ensemble.has(cleSegment(seg)));
      if (gardes.join('').trim()) lignes.push(gardes.join(''));
    }
    return { page: p.page, texte: lignes.join('\n') };
  });
}

// Sommaire : page dont la moitié des lignes au moins sont des entrées (titre, points de conduite, numéro de page) ou leur
// première ligne quand le titre est coupé, avec 4 entrées au moins et des numéros qui croissent (une baisse sur cinq
// tolérée). Elle ne produit aucun passage ; ses entrées donnent le niveau des titres retrouvés dans le texte.
const ENTREE = /^(.*\S)\s*(?:\.{3,}|…{2,}|(?:\.\s){3,}\.?)\s*(\d{1,4})\s*$/u;
const NUMERO = /^((?:\d{1,2}(?:\.\d{1,2}){0,4}|\p{Lu}(?:\.\d{1,2}){1,4})\.?)(?:\s*[-–•●]\s*|\s+|(?=\p{Lu}))(\S.*)$/u;
const LIGNE_COUPEE_MAX = 120;
const TITRE_SOMMAIRE_MAX = 160;

/** Numéro et titre d'une ligne de titre (« 3.1.2. Distance » → numéro « 3.1.2. », niveau 3). */
function decomposerTitre(texte) {
  const t = String(texte).trim();
  const m = NUMERO.exec(t);
  if (!m) return { numero: null, niveau: 1, reste: t };
  return { numero: m[1], niveau: m[1].replace(/\.$/, '').split('.').length, reste: m[2] };
}
/** Numéro d'un titre sans point final (« 3.1.2. » → « 3.1.2 »), null sans numéro. */
const numeroDe = (texte) => decomposerTitre(texte).numero?.replace(/\.$/, '') ?? null;
/** Niveau d'un titre non numéroté hors sommaire (« NOTE 1 », « ENTRETIEN ») : une feuille, qui ne coupe aucune branche. */
const NIVEAU_FEUILLE = 99;
const cleTitre = (texte) => decomposerTitre(texte).reste.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Entrées d'une page si c'est un sommaire, sinon null. */
function entreesDeSommaire(texte) {
  const lignes = texte.split('\n').map((l) => l.trim()).filter(Boolean);
  const entrees = [];
  let comptees = 0;
  lignes.forEach((ligne, i) => {
    const m = ENTREE.exec(ligne);
    if (!m) return;
    comptees += 1;
    const avant = i > 0 ? lignes[i - 1] : null;
    const coupee = avant && !ENTREE.exec(avant) && avant.length <= LIGNE_COUPEE_MAX && !(entrees.at(-1)?.ligne === i - 1);
    if (coupee) comptees += 1;
    const titre = `${coupee ? `${avant} ` : ''}${m[1]}`.replace(/[\s.…]+$/u, '').trim();
    entrees.push({ titre, page: Number(m[2]), ligne: i });
  });
  if (entrees.length < 4 || comptees / lignes.length < 0.5) return null;
  let baisses = 0;
  for (let i = 1; i < entrees.length; i += 1) if (entrees[i].page < entrees[i - 1].page) baisses += 1;
  if (baisses > (entrees.length - 1) / 5) return null;
  return entrees.map((e) => ({ titre: e.titre, niveau: decomposerTitre(e.titre).niveau, cle: cleTitre(e.titre), numero: numeroDe(e.titre) }))
    .filter((e) => e.cle && e.titre.length <= TITRE_SOMMAIRE_MAX);
}

/** Pages de sommaire retirées ; leurs entrées, dans l'ordre. */
function sansSommaire(pages) {
  const entrees = [];
  const gardees = pages.filter((p) => {
    const e = entreesDeSommaire(p.texte);
    if (!e) return true;
    entrees.push(...e);
    return false;
  });
  return { pages: gardees, entrees };
}

// Références : une section titrée « Bibliographie » ou « Références normatives » ne produit aucun passage (listes de
// normes et d'ouvrages : du bruit pour la recherche). « Références réglementaires » reste (un arrêté y est cité).
const REFERENCES = /^(?:bibliographie|references normatives|references bibliographiques)$/;

const ENTETE_MAX = 200;

/** Coupe un texte trop long en morceaux d'au plus `max` : à un saut de ligne, sinon en fin de phrase, sinon à un blanc. */
function couperTexte(texte, max) {
  const morceaux = [];
  let reste = texte;
  while (reste.length > max) {
    const fenetre = reste.slice(0, max + 1);
    const plancher = Math.floor(max / 2);
    let coupe = fenetre.lastIndexOf('\n');
    let sep = '\n';
    if (coupe < plancher) {
      coupe = -1;
      for (const m of fenetre.matchAll(/[.!?…]\s/g)) if (m.index + 1 >= plancher) coupe = m.index + 1;
      sep = ' ';
    }
    if (coupe < plancher) { coupe = fenetre.lastIndexOf(' '); sep = ' '; }
    if (coupe < plancher) { coupe = max; sep = ''; }
    morceaux.push({ texte: reste.slice(0, coupe).trimEnd(), sepApres: sep });
    reste = reste.slice(coupe).trimStart();
  }
  if (reste) morceaux.push({ texte: reste, sepApres: null });
  return morceaux;
}

/** Blocs d'une page : paragraphes (lignes vides), titres (ouvrent un bloc) et tableaux (lignes contiguës avec « | »). */
function blocsDePage(page, titreDe) {
  const blocs = [];
  let courant = null;
  let sepSuivant = '\n\n'; // séparateur avec ce qui précède (page précédente ou paragraphe précédent)
  const fermer = () => { if (courant) { blocs.push(courant); courant = null; } };

  for (const brute of page.texte.split('\n')) {
    const ligne = brute.trimEnd();
    if (!ligne.trim()) { fermer(); sepSuivant = '\n\n'; continue; }
    const tableau = estLigneTableau(ligne);
    const titre = tableau ? null : titreDe(ligne);
    if (courant && (titre || courant.tableau !== tableau)) { fermer(); sepSuivant = '\n'; }
    if (!courant) {
      courant = { lignes: [], sep: sepSuivant, page: page.page, titre: titre?.texte ?? null, niveau: titre?.niveau ?? null, tableau };
      sepSuivant = '\n';
    }
    courant.lignes.push(ligne);
  }
  fermer();

  // Morceaux d'au plus MORCEAU_MAX ; un tableau qui tient dans le maximum reste entier.
  const sortie = [];
  for (const b of blocs) {
    const texte = b.lignes.join('\n').trim();
    const limite = b.tableau && texte.length <= DECOUPAGE.cible_max ? Infinity : MORCEAU_MAX;
    const morceaux = texte.length <= limite ? [{ texte, sepApres: null }] : couperTexte(texte, MORCEAU_MAX);
    let sep = b.sep;
    morceaux.forEach((m, i) => {
      sortie.push({ texte: m.texte, sep, page: b.page, titre: i === 0 ? b.titre : null, niveau: i === 0 ? b.niveau : null });
      sep = m.sepApres ?? '\n';
    });
  }
  return sortie;
}

/** Contexte d'un passage : un seul titre = « [Section : X] », deux niveaux ou plus = « [Chemin : A > B > C] ». */
function contexteSection(chemin) {
  if (!chemin?.length) return '';
  return chemin.length === 1 ? ` [Section : ${chemin[0]}]` : ` [Chemin : ${chemin.join(' > ')}]`;
}
const enTete = (titre, entete, debut, fin, chemin) =>
  `[Document : ${titre}]${entete ? ` [En-tête : ${entete}]` : ''} ${debut === fin ? `[Page ${debut}]` : `[Pages ${debut}-${fin}]`}${contexteSection(chemin)}`;

/**
 * Passages d'un document, dans l'ordre. `contenu` est le texte tel quel (montré et cité) ; `contenuIndexe` porte en
 * tête le contexte (« [Document : …] [Page N] [Section : …] » ou « [Chemin : A > B] », repris d'Arpet) : c'est lui
 * qui est vectorisé et indexé. `options.mentions` : mentions de la source du document (`mentionsDeSource`).
 * @param {{ titre?: string, pages?: Array<{ page: number, texte: string }>|null }|null} document
 * @param {{ mentions?: string[] }} [options]
 * @returns {Array<{ ordre: number, pageDebut: number, pageFin: number, titreSection: string|null, contenu: string, contenuIndexe: string }>}
 */
export function decouperDocument(document, options = {}) {
  const titreDoc = String(document?.titre ?? '').trim() || 'sans titre';
  const propres = sansMentions(pagesFrancaises((Array.isArray(document?.pages) ? document.pages : [])
    .filter((p) => p && Number.isInteger(p.page) && typeof p.texte === 'string' && p.texte.trim())
    .map((p) => ({ page: p.page, texte: p.texte.replace(/\r\n?/g, '\n') }))), options?.mentions)
    .filter((p) => p.texte.trim());
  const { pages: sansSom, entrees } = sansSommaire(propres);
  const { pages, entetes } = sansBruit(sansSom);
  const entete = entetes.join(' · ').slice(0, ENTETE_MAX);
  if (!pages.length) return [];

  const repetees = lignesRepetees(pages);
  // Titre d'une ligne : entrée du sommaire (niveau du sommaire, même sans numéro reconnu), sinon titre repéré par sa
  // forme (niveau de son numéro, 1 sans numéro). Les entrées se cherchent dans l'ordre : un titre répété (« Généralités »)
  // prend l'entrée qui suit la dernière trouvée.
  let pointeur = 0;
  const titreDe = (brute) => {
    const ligne = brute.trim();
    if (!ligne || repetees.has(ligne)) return null;
    if (entrees.length && ligne.length <= TITRE_SOMMAIRE_MAX) {
      const cle = cleTitre(ligne);
      if (cle) {
        const numero = numeroDe(ligne);
        const convient = (e) => e.cle === cle && e.numero === numero;
        let i = entrees.findIndex((e, k) => k >= pointeur && convient(e));
        if (i < 0) i = entrees.findIndex(convient);
        if (i >= 0) { pointeur = i + 1; return { texte: ligne, niveau: entrees[i].niveau }; }
      }
    }
    if (!estTitre(ligne)) return null;
    const { numero, niveau } = decomposerTitre(ligne);
    return { texte: ligne, niveau: numero ? niveau : NIVEAU_FEUILLE };
  };

  const passages = [];
  let chemin = []; // titres en vigueur, du plus haut au plus bas : [{ texte, niveau }]
  let exclusion = null; // niveau d'une section de références en cours (ses blocs ne produisent rien)
  let tampon = null;
  const titres = () => chemin.map((t) => t.texte);

  const vider = () => {
    if (!tampon) return;
    passages.push({
      ordre: passages.length, pageDebut: tampon.debut, pageFin: tampon.fin, titreSection: tampon.chemin.at(-1) ?? null,
      contenu: tampon.contenu, contenuIndexe: `${enTete(titreDoc, entete, tampon.debut, tampon.fin, tampon.chemin)}\n${tampon.contenu}`,
    });
    tampon = null;
  };

  for (const page of pages) {
    for (const bloc of blocsDePage(page, titreDe)) {
      if (bloc.titre) {
        if (exclusion != null && bloc.niveau <= exclusion) exclusion = null;
        if (exclusion == null && REFERENCES.test(cleTitre(bloc.titre))) { vider(); exclusion = bloc.niveau; }
      }
      if (exclusion != null) continue;
      const assez = tampon && tampon.contenu.length >= DECOUPAGE.minimum;
      if (assez && bloc.titre) vider();
      if (assez && tampon && tampon.contenu.length + bloc.sep.length + bloc.texte.length > DECOUPAGE.cible_max) vider();
      if (bloc.titre) chemin = [...chemin.filter((t) => t.niveau < bloc.niveau), { texte: bloc.titre, niveau: bloc.niveau }];
      if (!tampon) tampon = { contenu: bloc.texte, debut: bloc.page, fin: bloc.page, chemin: titres() };
      else {
        tampon.contenu += bloc.sep + bloc.texte;
        tampon.fin = bloc.page;
        if (!tampon.chemin.length && bloc.titre) tampon.chemin = titres();
      }
      if (tampon.contenu.length >= DECOUPAGE.cible_min) vider();
    }
    // Fin de page : un passage ne déborde sur la page suivante que s'il est encore sous le minimum.
    if (tampon && tampon.contenu.length >= DECOUPAGE.minimum) vider();
  }
  vider();
  return passages;
}
