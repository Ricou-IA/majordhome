/**
 * usePanneauBibliotheque.js — panneau de droite de la saisie d'un devis : aperçu du document ou bibliothèque d'articles
 * (retour d'Eric 2026-12-15 : « la bibliothèque devrait être de front avec le devis »).
 * `cible` est l'élément du panneau où DevisStepLines rend la bibliothèque du chapitre actif ; `vue` dit ce que montre
 * le panneau. Sous l'écran large le panneau n'existe pas : la bibliothèque s'ouvre alors en fenêtre, comme avant.
 */
import { useMemo, useState } from 'react';

export const VUE_APERCU = 'apercu';
export const VUE_BIBLIOTHEQUE = 'bibliotheque';

/** @returns {{ cible: HTMLElement | null, setCible: (el: HTMLElement | null) => void, vue: string, setVue: (v: string) => void }} */
export function usePanneauBibliotheque() {
  const [cible, setCible] = useState(null);
  const [vue, setVue] = useState(VUE_APERCU);
  return useMemo(() => ({ cible, setCible, vue, setVue }), [cible, vue]);
}
