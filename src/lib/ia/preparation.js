// src/lib/ia/preparation.js — décision de la boucle de préparation des documents d'une notice (module PUR).
// L'edge `ia-notice` prépare UN document par appel (≤ 4 pages) : l'écran rappelle `preparer` jusqu'à `pret` ou `echec`.

/** Appels `preparer` au plus par lancement de la préparation (garde-fou anti-boucle). */
export const PREPARER_APPELS_MAX = 40;

/** Attente (ms) avant de réessayer quand un autre appel tient le document. */
export const ATTENTE_OCCUPE_MS = 5000;

/**
 * Que faire après un appel `preparer` ?
 *  - `suivant` : document terminé (`pret` ou `echec`), passer au document suivant ;
 *  - `continuer` : le document a avancé (nouvelles pages lues), rappeler tout de suite ;
 *  - `attendre` : occupé (un autre appel tient le document) ou aucun progrès, réessayer après `ATTENTE_OCCUPE_MS` ;
 *  - `limite` : document pas terminé et plus aucun appel permis (inutile d'attendre).
 * @param {{ statut?: string, pages_faites?: number|null } | null | undefined} resultat réponse de `preparer`
 * @param {number|null} pagesAvant pages faites connues avant l'appel (null = inconnu)
 * @param {number} [appelsRestants] appels encore permis après celui-ci (défaut : illimité)
 * @returns {'suivant' | 'continuer' | 'attendre' | 'limite'}
 */
export function prochaineEtape(resultat, pagesAvant, appelsRestants = Infinity) {
  const statut = resultat?.statut;
  if (statut === 'pret' || statut === 'echec') return 'suivant';
  if (appelsRestants <= 0) return 'limite';
  if (statut === 'occupe') return 'attendre';
  const faites = resultat?.pages_faites;
  if (typeof faites !== 'number') return 'attendre';
  return faites > (typeof pagesAvant === 'number' ? pagesAvant : -1) ? 'continuer' : 'attendre';
}
