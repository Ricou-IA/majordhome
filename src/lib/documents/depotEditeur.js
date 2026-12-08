// src/lib/documents/depotEditeur.js — quels fichiers du Drive d'un éditeur sont déposés dans la bibliothèque commune (module PUR).
// Spec : docs/superpowers/specs/2026-12-05-etiquetage-documents-reference-commune-design.md § 5.8, 5.9.
// Non copié pour Deno : seul le script `scripts/documents/depot-editeur.mjs` s'en sert.

/** Dossiers du Drive retenus (chemin complet depuis la racine, comparé par segments, sans tenir compte de la casse). */
export const DOSSIERS_RETENUS = Object.freeze([
  'NOTICES', 'VUES ECLATEES', 'DOCUMENTATIONS TECHNIQUES',
  'SAV/MANUEL TECHNICIEN', 'SAV/RADIOCOMMANDES', 'SAV/CARTES LX', 'SAV/CARTES HOTTOH', 'SAV/_ELECTRONIQUE THE MIND',
  'SAV/NOTICES SIMPLIFIEES ENTRETIEN', 'SAV/ENTRETIEN RAMONAGE', 'SAV/MOTOREDUCTEURS', 'SAV/INFORMATIONS DIVERSES',
  'FICHES DOP', 'DTA', 'ECODESIGN', 'CIRCULAIRES', 'VIS SANS FIN',
]);

/**
 * Dossiers écartés, avec leur raison. `motif` : chemin complet (préfixe de segments) ou, avec « * », début d'un segment
 * (`partout: true` = à n'importe quelle position ; « FORMATION* » écarte FORMATIONS EDILKAMIN, FORMATION BOTTAREL 2026…). Testés AVANT le type du fichier.
 */
export const EXCLUS = Object.freeze([
  { motif: 'CIRCULAIRES/RETOUR PIECES SAV', raison: 'formulaire_distributeur' },
  { motif: 'SAV/_FIRMWARES', raison: 'micrologiciel' },
  { motif: 'SAV/PROCEDURES SAV', raison: 'procedures_sav' },
  { motif: 'SAV/NOTE PRO', raison: 'note_pro' },
  { motif: 'PHOTOS HD', raison: 'photo' },
  { motif: 'CATALOGUES', raison: 'catalogue' },
  { motif: 'TARIF', raison: 'tarif' },
  { motif: 'FORMATION*', raison: 'formation' },
  { motif: 'NOUVEAUTES*', raison: 'nouveautes' },
  { motif: 'AIR KARE', raison: 'air_kare' },
  { motif: 'LOGO*', raison: 'logo', partout: true },
]);

const OFFICE = new Set(['docx', 'pptx', 'ppsx']);
const TABLEURS = new Set(['xlsx', 'xls']);

const segmentsDe = (chemin) => String(chemin ?? '').split('/').map((s) => s.trim().toLowerCase()).filter(Boolean);

function correspond(segments, motif) {
  const m = motif.toLowerCase().split('/');
  if (segments.length < m.length) return false;
  return m.every((p, i) => (p.endsWith('*') ? segments[i].startsWith(p.slice(0, -1)) : segments[i] === p));
}

function extensionDe(chemin) {
  const nom = String(chemin ?? '').split('/').pop() ?? '';
  const i = nom.lastIndexOf('.');
  return i > 0 ? nom.slice(i + 1).toLowerCase() : '';
}

/**
 * Faut-il déposer ce fichier du Drive ? Ordre : dossier écarté, puis type de fichier, puis dossier retenu.
 * @param {{ chemin: string, mimeType?: string }} fichier
 * @returns {{ garde: boolean, conversion: boolean, raison: string }}
 */
export function retenir({ chemin, mimeType }) {
  const segments = segmentsDe(chemin);
  for (const { motif, raison, partout } of EXCLUS) {
    // `partout` : le motif vise un segment à n'importe quelle position (dossier ou nom de fichier), les autres sont ancrés à la racine.
    const touche = partout ? segments.some((_, i) => correspond(segments.slice(i), motif)) : correspond(segments, motif);
    if (touche) return { garde: false, conversion: false, raison };
  }
  const ext = extensionDe(chemin);
  const mime = String(mimeType ?? '').toLowerCase();
  let conversion = false;
  if (TABLEURS.has(ext)) return { garde: false, conversion: false, raison: 'tableur' };
  if (ext === 'pdf' || (!ext && mime === 'application/pdf')) conversion = false;
  else if (OFFICE.has(ext)) conversion = true;
  else if (mime.startsWith('image/')) return { garde: false, conversion: false, raison: 'image' };
  else if (mime.startsWith('video/')) return { garde: false, conversion: false, raison: 'video' };
  else return { garde: false, conversion: false, raison: 'type_non_retenu' };
  if (!DOSSIERS_RETENUS.some((d) => correspond(segments, d))) return { garde: false, conversion: false, raison: 'dossier_non_retenu' };
  return { garde: true, conversion, raison: conversion ? 'office_a_convertir' : 'pdf' };
}

/**
 * Lit le CSV d'inventaire (séparateur « ; », guillemets doubles facultatifs, UTF-8) en objets nommés d'après l'en-tête.
 * @param {string} texte
 * @returns {Array<Record<string, string>>}
 */
export function lireInventaire(texte) {
  const lignes = [];
  let champ = ''; let ligne = []; let entre = false;
  const brut = String(texte ?? '');
  const s = brut.charCodeAt(0) === 0xFEFF ? brut.slice(1) : brut;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (entre) {
      if (c === '"' && s[i + 1] === '"') { champ += '"'; i++; } else if (c === '"') entre = false; else champ += c;
    } else if (c === '"' && champ === '') entre = true;
    else if (c === ';') { ligne.push(champ); champ = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      ligne.push(champ); champ = '';
      if (ligne.some((v) => v !== '')) lignes.push(ligne);
      ligne = [];
    } else champ += c;
  }
  if (champ !== '' || ligne.length) { ligne.push(champ); lignes.push(ligne); }
  const [entete, ...corps] = lignes;
  if (!entete) return [];
  return corps.map((l) => Object.fromEntries(entete.map((nom, i) => [nom, l[i] ?? ''])));
}

/**
 * Récapitulatif d'un dépôt : invariant lus = déposés + déjà présents + écartés + en échec.
 * @param {{ lus: number, deposes: number, dejaPresents: number, ecartes: Record<string, number>, echecs: number }} c
 * @returns {{ lus: number, deposes: number, deja_presents: number, ecartes: Record<string, number>, ecartes_total: number, echecs: number, invariant: boolean }}
 */
export function recapitulatif(c) {
  const ecartesTotal = Object.values(c.ecartes).reduce((a, n) => a + n, 0);
  return {
    lus: c.lus, deposes: c.deposes, deja_presents: c.dejaPresents,
    ecartes: c.ecartes, ecartes_total: ecartesTotal, echecs: c.echecs,
    invariant: c.lus === c.deposes + c.dejaPresents + ecartesTotal + c.echecs,
  };
}

/**
 * Profil « bibliothèque » (Batipedia, guides, normes…) : tout PDF du dossier est déposé, sans tri par dossier.
 * Les raccourcis Google (.gdoc, .gsheet) et tout autre type sont écartés.
 * @param {{ chemin: string, mimeType?: string }} fichier
 * @returns {{ garde: boolean, conversion: boolean, raison: string }}
 */
export function retenirBibliotheque({ chemin, mimeType }) {
  const ext = extensionDe(chemin);
  if (ext === 'pdf' || (!ext && String(mimeType ?? '').toLowerCase() === 'application/pdf')) return { garde: true, conversion: false, raison: 'pdf' };
  return { garde: false, conversion: false, raison: 'type_non_retenu' };
}

/**
 * Profil d'un dépôt. `edilkamin` : Drive d'un fabricant (dossiers retenus, marque, type déduit du chemin).
 * `bibliotheque` : documents de métier sans marque (type `autre`, `source` notée dans l'indice).
 * @param {string} nom
 * @param {{ marque?: string|null, source?: string|null }} [options]
 * @returns {{ retenir: Function, marque: string|null, type: string|null, source: string|null, nettoyer: boolean }}
 */
export function profilDepot(nom, { marque = null, source = null } = {}) {
  if (nom === 'edilkamin') return { retenir, marque: marque ?? 'edilkamin', type: null, source: null, nettoyer: false };
  // Documents téléchargés d'un abonnement : filigrane de l'abonné retiré avant le dépôt (scripts/documents/nettoyer-filigrane.py).
  if (nom === 'bibliotheque') return { retenir: retenirBibliotheque, marque: null, type: 'autre', source: source ?? null, nettoyer: true, nature: true };
  throw new Error(`profil_inconnu : ${nom}`);
}

/**
 * Inventaire (même forme que `lireInventaire`) bâti depuis la liste des fichiers d'un dossier local.
 * @param {string[]} chemins chemins relatifs au dossier, séparateur « / » ou « \ »
 * @returns {Array<{ chemin: string, mimeType: string }>}
 */
export function inventaireDepuisListe(chemins) {
  return chemins.map((c) => String(c).replace(/\\/g, '/'))
    .sort((a, b) => a.localeCompare(b))
    .map((chemin) => ({ chemin, mimeType: extensionDe(chemin) === 'pdf' ? 'application/pdf' : '' }));
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const compact = (t) => String(t ?? '').replace(/\s+/g, '');

/**
 * Pages où le filigrane appris est encore lisible (contrôle final d'un dépôt de bibliothèque, après le nettoyage).
 * Cherché sans les blancs : chaque ligne apprise, et chaque adresse e-mail qu'elle porte (identifiant de l'abonné).
 * @param {string[]} pages texte de chaque page, tel que le lit l'ingestion (unpdf)
 * @param {string[]} lignes lignes du filigrane apprises par nettoyer-filigrane.py
 * @returns {number[]} numéros de page (à partir de 1) qui portent encore le filigrane ; vide = propre
 */
export function pagesAvecFiligrane(pages, lignes) {
  const motifs = new Set();
  for (const l of lignes ?? []) {
    if (compact(l)) motifs.add(compact(l));
    for (const m of String(l).match(EMAIL) ?? []) motifs.add(compact(m));
  }
  if (!motifs.size) return [];
  return (pages ?? []).flatMap((t, i) => {
    const c = compact(t);
    return [...motifs].some((m) => c.includes(m)) ? [i + 1] : [];
  });
}
