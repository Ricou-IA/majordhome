/**
 * ancienneAdresse.js — sortir un poste de l'ancienne adresse de l'application
 * ============================================================================
 * L'ancienne adresse renvoie vers app.arpet.ai depuis le 2026-12-13, mais un
 * navigateur qui y avait déjà ouvert l'application la sert depuis son service
 * worker, sans passer par le serveur, et refuse une mise à jour redirigée : il
 * restait bloqué sur la version du jour de la bascule (constaté le 2026-12-24).
 * vercel.json y sert donc les fichiers de l'application (seules les pages sont
 * renvoyées) ; la version à jour, au démarrage, part vers la nouvelle adresse.
 * Jamais en pleine saisie. Le service worker reste : la page le réinstallerait.
 *
 * Test : node --test scripts/ancienne-adresse.test.mjs
 * ============================================================================
 */

import { adresseApplication } from './orgBranding.js';

const ANCIEN_HOTE = 'majordhome.vercel.app';

/**
 * @param {{ hostname: string, pathname: string, search: string, hash: string }} location
 * @returns {string|null} la même page sur l'adresse actuelle, null si l'on y est déjà
 */
export function adresseAJour({ hostname, pathname, search, hash }) {
  return hostname === ANCIEN_HOTE ? `${adresseApplication()}${pathname}${search}${hash}` : null;
}
