// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/documents/decoupage.js — ne pas éditer.
// src/lib/documents/decoupage.js — découpage d'un document en passages (module PUR, copié pour Deno).
// Spec : docs/superpowers/specs/2026-11-29-outil-documents-rag-design.md § 5.4. Règle FIXE (pas de modèle) : le texte
// vérifié de `document_textes` est découpé par page, puis par paragraphes, en ouvrant une section aux titres.
// Invariant testé : le contenu des passages, mis bout à bout, est le texte des pages — rien n'est perdu, rien n'est
// réécrit (seuls les blancs entre deux morceaux changent). Changer une règle = incrémenter DECOUPAGE.version.
import { DECOUPAGE } from './reglages.js';

/** Taille au plus d'un morceau non tableau : un reste sous le minimum + un morceau tient toujours dans le maximum. */
const MORCEAU_MAX = DECOUPAGE.cible_max - DECOUPAGE.minimum - 2;
const TITRE_MAX = 80;

const estLigneTableau = (ligne) => ligne.includes('|');

/** Titre numéroté (« 3.2 Remplacement », « 1. Installation ») ou ligne courte tout en majuscules. */
function estTitre(ligne) {
  const l = ligne.trim();
  if (l.length < 3 || l.length > TITRE_MAX || estLigneTableau(l)) return false;
  if (/^(?:\d{1,2}(?:\.\d{1,2}){1,3}|\d{1,2}\.)\s+\p{Lu}/u.test(l) && !/[.;,]$/.test(l)) return true;
  const lettres = l.match(/\p{L}/gu) || [];
  return lettres.length >= 4 && !/\p{Ll}/u.test(l) && /\p{L}{3}/u.test(l);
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
function blocsDePage(page, repetees) {
  const blocs = [];
  let courant = null;
  let sepSuivant = '\n\n'; // séparateur avec ce qui précède (page précédente ou paragraphe précédent)
  const fermer = () => { if (courant) { blocs.push(courant); courant = null; } };

  for (const brute of page.texte.split('\n')) {
    const ligne = brute.trimEnd();
    if (!ligne.trim()) { fermer(); sepSuivant = '\n\n'; continue; }
    const tableau = estLigneTableau(ligne);
    const titre = !tableau && !repetees.has(ligne.trim()) && estTitre(ligne) ? ligne.trim() : null;
    if (courant && (titre || courant.tableau !== tableau)) { fermer(); sepSuivant = '\n'; }
    if (!courant) {
      courant = { lignes: [], sep: sepSuivant, page: page.page, titre, tableau };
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
      sortie.push({ texte: m.texte, sep, page: b.page, titre: i === 0 ? b.titre : null });
      sep = m.sepApres ?? '\n';
    });
  }
  return sortie;
}

const enTete = (titre, debut, fin, section) =>
  `[Document : ${titre}] ${debut === fin ? `[Page ${debut}]` : `[Pages ${debut}-${fin}]`}${section ? ` [Section : ${section}]` : ''}`;

/**
 * Passages d'un document, dans l'ordre. `contenu` est le texte tel quel (montré et cité) ; `contenuIndexe` porte en
 * tête le contexte (« [Document : …] [Page N] [Section : …] », repris d'Arpet) : c'est lui qui est vectorisé et indexé.
 * @param {{ titre?: string, pages?: Array<{ page: number, texte: string }>|null }|null} document
 * @returns {Array<{ ordre: number, pageDebut: number, pageFin: number, titreSection: string|null, contenu: string, contenuIndexe: string }>}
 */
export function decouperDocument(document) {
  const titreDoc = String(document?.titre ?? '').trim() || 'sans titre';
  const pages = (Array.isArray(document?.pages) ? document.pages : [])
    .filter((p) => p && Number.isInteger(p.page) && typeof p.texte === 'string' && p.texte.trim())
    .map((p) => ({ page: p.page, texte: p.texte.replace(/\r\n?/g, '\n') }));
  if (!pages.length) return [];

  const repetees = lignesRepetees(pages);
  const passages = [];
  let section = null; // titre en vigueur
  let tampon = null;

  const vider = () => {
    if (!tampon) return;
    passages.push({
      ordre: passages.length, pageDebut: tampon.debut, pageFin: tampon.fin, titreSection: tampon.section,
      contenu: tampon.contenu, contenuIndexe: `${enTete(titreDoc, tampon.debut, tampon.fin, tampon.section)}\n${tampon.contenu}`,
    });
    tampon = null;
  };

  for (const page of pages) {
    for (const bloc of blocsDePage(page, repetees)) {
      const assez = tampon && tampon.contenu.length >= DECOUPAGE.minimum;
      if (assez && bloc.titre) vider();
      if (assez && tampon && tampon.contenu.length + bloc.sep.length + bloc.texte.length > DECOUPAGE.cible_max) vider();
      if (bloc.titre) section = bloc.titre;
      if (!tampon) tampon = { contenu: bloc.texte, debut: bloc.page, fin: bloc.page, section };
      else {
        tampon.contenu += bloc.sep + bloc.texte;
        tampon.fin = bloc.page;
        if (!tampon.section && bloc.titre) tampon.section = bloc.titre;
      }
      if (tampon.contenu.length >= DECOUPAGE.cible_min) vider();
    }
    // Fin de page : un passage ne déborde sur la page suivante que s'il est encore sous le minimum.
    if (tampon && tampon.contenu.length >= DECOUPAGE.minimum) vider();
  }
  vider();
  return passages;
}
