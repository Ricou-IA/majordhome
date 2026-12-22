// src/lib/devisTeintes.js
// Teintes du devis remis au client (PDF et aperçu), à partir des deux couleurs de l'entreprise. Module PUR.
// Le document est aussi IMPRIMÉ (Eric 2026-12-22) : pas d'aplat, la couleur ne sert qu'aux traits et aux titres ;
// un titre se lit toujours, même en noir et blanc, et un texte n'est jamais en gris clair.
// Testé par scripts/devis-document-model.test.mjs.
import { contraste, teintesDeMarque } from './pagePublique.js';

const BLANC = '#ffffff';
const COULEUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
/** Contraste d'un titre sur le papier (4,5 est le minimum pour un texte ; la marge sert à l'impression). */
const CONTRASTE_TITRE = 5;
/** Sous ce contraste, un trait ne se voit pas sur le papier (couleur presque blanche). */
const CONTRASTE_TRAIT = 1.3;

/** La couleur foncée, à teinte égale, jusqu'à se lire en titre sur du blanc. */
function lisible(couleur) {
  let c = teintesDeMarque(couleur).accent;
  while (contraste(c, BLANC) < CONTRASTE_TITRE) {
    c = `#${[1, 3, 5].map((i) => Math.floor(parseInt(c.slice(i, i + 2), 16) * 0.95).toString(16).padStart(2, '0')).join('')}`;
  }
  return c;
}

/**
 * @param {string|null|undefined} principale couleur de l'entreprise (`accent_color`) : les traits forts
 * @param {string|null|undefined} [secondaire] seconde couleur (`secondary_color`) : les titres ; absente ou
 *   mal formée, les titres prennent la principale, foncée s'il le faut
 */
export function teintesDuDevis(principale, secondaire) {
  const titre = lisible(COULEUR.test(String(secondaire ?? '').trim()) ? String(secondaire).trim() : principale);
  const trait = teintesDeMarque(principale).accent;
  return {
    trait: contraste(trait, BLANC) < CONTRASTE_TRAIT ? titre : trait,
    titre,
    encre: '#1f2328',   // texte courant, montants, traits du tableau
    detail: '#374151',  // description d'une ligne, conditions
    second: '#454c57',  // coordonnées, pied de page
    filet: '#aab0ba',   // séparation entre deux lignes (jamais un texte)
  };
}
