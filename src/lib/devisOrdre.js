// src/lib/devisOrdre.js
// Réordonner un devis par glisser-déposer — module PUR, testé (scripts/devis-ordre.test.mjs).
// Le devis est une liste PLATE (titre de chapitre suivi de ses lignes) : on la découpe en blocs, on déplace, on
// ré-aplatit. Demande d'Eric (2026-10-25) : déplacer les chapitres et les lignes à la souris plutôt qu'avec + / −.

import { estLigneAide } from './devisAides.js';

/**
 * Découpe en blocs : { titre, lignes }. Les lignes avant le premier chapitre forment un bloc sans titre (titre null).
 * @param {Array<{ line_type: string }>} lines
 * @returns {Array<{ titre: object | null, lignes: object[] }>}
 */
export function blocs(lines) {
  const out = [];
  for (const l of lines || []) {
    if (l.line_type === 'section_title') { out.push({ titre: l, lignes: [] }); continue; }
    if (!out.length) out.push({ titre: null, lignes: [] });
    out[out.length - 1].lignes.push(l);
  }
  return out;
}

/**
 * Liste plate depuis des blocs.
 * @param {Array<{ titre: object | null, lignes: object[] }>} bs
 * @returns {object[]}
 */
export function aplatir(bs) {
  return bs.flatMap((b) => (b.titre ? [b.titre, ...b.lignes] : b.lignes));
}

/**
 * Déplace une ligne. Les index de bloc comptent le bloc sans titre s'il existe (blocs(lines)).
 * Hors bornes ⇒ liste inchangée.
 * @param {object[]} lines
 * @param {{ deBloc: number, deRang: number, versBloc: number, versRang: number }} p
 * @returns {object[]}
 */
export function deplacerLigne(lines, { deBloc, deRang, versBloc, versRang }) {
  const bs = blocs(lines).map((b) => ({ titre: b.titre, lignes: [...b.lignes] }));
  const src = bs[deBloc];
  const dst = bs[versBloc];
  if (!src || !dst || deRang < 0 || deRang >= src.lignes.length) return [...lines];
  const [ligne] = src.lignes.splice(deRang, 1);
  dst.lignes.splice(Math.max(0, Math.min(versRang, dst.lignes.length)), 0, ligne);
  return aplatir(bs);
}

/**
 * Déplace un chapitre avec ses lignes. Les rangs ne comptent que les chapitres TITRÉS ; le bloc sans titre reste en
 * tête. Hors bornes ⇒ liste inchangée.
 * @param {object[]} lines
 * @param {number} de
 * @param {number} vers
 * @returns {object[]}
 */
export function deplacerChapitre(lines, de, vers) {
  const bs = blocs(lines);
  const tete = bs.length && !bs[0].titre ? [bs[0]] : [];
  const chapitres = bs.slice(tete.length);
  if (de < 0 || de >= chapitres.length || vers < 0 || vers >= chapitres.length) return [...lines];
  const [c] = chapitres.splice(de, 1);
  chapitres.splice(vers, 0, c);
  return aplatir([...tete, ...chapitres]);
}

// Chapitres acceptables, dans l'ordre, pour les lignes d'un chapitre d'un type donné quand on change d'installation.
const SECOURS_TYPE = Object.freeze({
  equipement: ['equipement', 'libre', 'option'],
  option: ['option', 'libre', 'equipement'],
  stock: ['stock', 'option', 'libre'],
  main_oeuvre: ['main_oeuvre', 'libre'],
  libre: ['libre', 'option', 'equipement'],
  fumisterie: ['fumisterie', 'libre', 'option'],
});

/**
 * Changer d'installation SANS perdre de ligne (retour d'Eric 2026-10-25 : après un import d'offre, l'installation ne
 * se changeait plus — la confirmation supprimait tout). Les chapitres de la nouvelle installation remplacent les
 * anciens ; les lignes de chaque ancien chapitre vont dans le chapitre de même titre, sinon le premier du même type
 * (puis d'un type de secours), dans leur ordre. Un ancien chapitre sans place est gardé tel quel en fin de devis ;
 * un ancien chapitre vide disparaît ; un chapitre qui porte la prime CEE reste entier, en fin de devis ; les lignes avant le premier chapitre restent en tête.
 * @param {object[]} lines devis actuel (liste plate)
 * @param {object[]} sections titres de chapitre de la nouvelle installation (line_type 'section_title')
 * @param {{ typeAvant: (titre: string) => string, typeApres: (titre: string) => string }} types
 * @returns {object[]}
 */
export function reclasserDansSections(lines, sections, { typeAvant, typeApres }) {
  const anciens = blocs(lines);
  const tete = anciens.length && !anciens[0].titre ? anciens[0].lignes : [];
  const cle = (t) => String(t ?? '').trim().toLowerCase();
  const nouveaux = (sections || []).map((t) => ({ titre: t, type: typeApres(t.designation), lignes: [] }));
  const gardes = [];
  for (const b of anciens) {
    if (!b.titre || !b.lignes.length) continue;
    if (b.lignes.some(estLigneAide)) { gardes.push(b); continue; }
    let cible = nouveaux.find((n) => cle(n.titre.designation) === cle(b.titre.designation)) || null;
    const type = typeAvant(b.titre.designation);
    for (const t of SECOURS_TYPE[type] || [type]) {
      if (cible) break;
      cible = nouveaux.find((n) => n.type === t) || null;
    }
    if (cible) cible.lignes.push(...b.lignes);
    else gardes.push(b);
  }
  return [...tete, ...aplatir(nouveaux), ...aplatir(gardes)];
}

/**
 * Ajoute des lignes d'articles à un chapitre (bibliothèque à côté du devis : un clic = un ajout, plusieurs clics de
 * suite sur le même article). Un article déjà posé dans CE chapitre, sous la même référence, voit sa quantité
 * augmenter plutôt que de faire une seconde ligne ; toute autre ligne se pose en fin de chapitre. Les autres chapitres
 * ne sont jamais touchés, et une ligne sans article (ligne libre) fait toujours une nouvelle ligne.
 * @param {object[]} lines liste plate du devis
 * @param {number} indexChapitre index de la ligne `section_title` du chapitre
 * @param {object[]} nouvelles lignes à poser
 * @returns {object[]} nouvelle liste (l'entrée n'est pas modifiée)
 */
export function ajouterAuChapitre(lines, indexChapitre, nouvelles) {
  const out = [...(lines || [])];
  if (out[indexChapitre]?.line_type !== 'section_title') return [...out, ...(nouvelles || [])];
  for (const n of nouvelles || []) {
    let fin = indexChapitre + 1;
    while (fin < out.length && out[fin].line_type !== 'section_title') fin += 1;
    let deja = -1;
    if (n.catalog_item_id) {
      for (let i = indexChapitre + 1; i < fin; i++) {
        if (out[i].catalog_item_id === n.catalog_item_id && (out[i].reference || '') === (n.reference || '')) { deja = i; break; }
      }
    }
    if (deja >= 0) out[deja] = { ...out[deja], quantity: (Number(out[deja].quantity) || 0) + (Number(n.quantity) || 0) };
    else out.splice(fin, 0, n);
  }
  return out;
}

/**
 * Rang d'un chapitre (0 = premier) depuis l'index de sa ligne de titre, et l'inverse. Le rang survit aux ajouts et aux
 * retraits de lignes, pas l'index : c'est lui que garde la bibliothèque ouverte à côté du devis.
 * @param {Array<{ line_type: string }>} lines
 * @param {number} index index de la ligne `section_title`
 * @returns {number} rang, ou -1 si l'index n'est pas un titre de chapitre
 */
export function rangDuChapitre(lines, index) {
  if (lines?.[index]?.line_type !== 'section_title') return -1;
  let rang = -1;
  for (let i = 0; i <= index; i++) if (lines[i].line_type === 'section_title') rang += 1;
  return rang;
}

/**
 * @param {Array<{ line_type: string }>} lines
 * @param {number} rang rang du chapitre (0 = premier)
 * @returns {number} index de sa ligne de titre, ou -1 s'il n'existe pas
 */
export function indexDuChapitre(lines, rang) {
  let n = -1;
  for (let i = 0; i < (lines || []).length; i++) {
    if (lines[i].line_type === 'section_title') { n += 1; if (n === rang) return i; }
  }
  return -1;
}
