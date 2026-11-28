// ⚠️ COPIE GÉNÉRÉE par scripts/sync-tournee-engine.mjs depuis src/lib/ia/lisibilite.js — ne pas éditer.
// src/lib/ia/lisibilite.js — lisibilité d'un document PDF (module PUR, copié pour Deno par sync:tournee-engine).
// Aucun import. Mesure la part de mots français dans le texte extrait d'un PDF pour choisir la méthode de lecture.

/** Part minimale de mots français pour juger un texte extrait lisible tel quel. */
export const SEUIL_LISIBLE = 0.08;

/** Part minimale de mots français, après décalage, pour juger le texte décalé exploitable. */
export const SEUIL_DECALAGE = 0.15;

/** Longueur (après trim) en dessous de laquelle une page est comptée vide. */
const LONGUEUR_PAGE_VIDE = 20;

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

/**
 * Corrige les polices à lettres décalées : +31 sur les points de code 0x21–0x5F,
 * tout autre caractère est conservé tel quel.
 * @param {string} texte
 * @returns {string}
 */
export function decaler(texte) {
  let sortie = '';
  for (const c of String(texte ?? '')) {
    const p = c.codePointAt(0);
    sortie += p >= 0x21 && p <= 0x5f ? String.fromCodePoint(p + 31) : c;
  }
  return sortie;
}

/**
 * Choisit la méthode de lecture d'un document d'après le texte extrait de ses pages.
 * - `texte` : le texte extrait est lisible tel quel ;
 * - `decalage` : lisible une fois les lettres décalées corrigées ;
 * - `lecture_image` : sinon (pages vides, texte illisible) ; il faut lire les pages comme des images.
 * @param {string[]} pages texte extrait, une entrée par page
 * @returns {{ methode: 'texte' | 'decalage' | 'lecture_image', pages: string[], qualite: { part: number, pagesVides: number } }}
 */
export function choisirMethode(pages) {
  const liste = Array.isArray(pages) ? pages.map((p) => String(p ?? '')) : [];
  const pagesVides = liste.filter((p) => p.trim().length < LONGUEUR_PAGE_VIDE).length;
  const pleines = liste.filter((p) => p.trim().length >= LONGUEUR_PAGE_VIDE);
  if (pleines.length === 0) {
    return { methode: 'lecture_image', pages: liste, qualite: { part: 0, pagesVides } };
  }
  const part = partMotsFrancais(pleines.join(' '));
  if (part >= SEUIL_LISIBLE) return { methode: 'texte', pages: liste, qualite: { part, pagesVides } };
  const decalees = liste.map(decaler);
  const partDecalee = partMotsFrancais(decalees.filter((p) => p.trim().length >= LONGUEUR_PAGE_VIDE).join(' '));
  if (partDecalee >= SEUIL_DECALAGE) {
    return { methode: 'decalage', pages: decalees, qualite: { part: partDecalee, pagesVides } };
  }
  return { methode: 'lecture_image', pages: liste, qualite: { part: Math.max(part, partDecalee), pagesVides } };
}
