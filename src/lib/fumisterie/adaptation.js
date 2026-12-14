// src/lib/fumisterie/adaptation.js
// Un gabarit sert plusieurs configurations (G1 : PTR bois, PLA granulés, chaudière…). Ce module l'ajuste à la
// configuration choisie, sans rien stocker : seule définition des diamètres proposés et de la nature du
// raccordement (Eric 2026-12-11 : « dans le cadre d'un conduit étanche il faut descendre jusqu'au poêle en
// coaxial », « dans le cadre de poêle granulé les diamètres doivent aussi s'adapter », « proposer du 200 n'est
// pas possible »). Le formulaire, la validation, le calcul et la coupe lisent tous le gabarit ajusté.

import { avecBoisseauSurMesure } from './boisseau.js';

/** Diamètres de la gamme concentrique PLA (Ø intérieur / extérieur : 80/125, 100/150, 130/200). */
export const DIAMETRES_PLA = [80, 100, 130];
/** Diamètres d'un poêle à granulés (buse Ø80 ou Ø100). */
export const DIAMETRES_POELE_GRANULES = [80, 100];

const GAMMES_CONCENTRIQUES = ['PLA'];

/**
 * Le raccordement (de la buse au plafond) est concentrique quand toutes les pièces de son tronçon sont d'une
 * gamme concentrique : l'appareil étanche est alors raccordé en coaxial jusqu'à sa buse.
 * @param {Array<{ troncon?: string|null, gammes?: string[]|null }>|null|undefined} composants
 * @returns {boolean}
 */
export function raccordementConcentrique(composants) {
  const pieces = (composants || []).filter((c) => c.troncon === 'raccordement_sp');
  return pieces.length > 0 && pieces.every((c) => (c.gammes || []).length > 0 && c.gammes.every((g) => GAMMES_CONCENTRIQUES.includes(g)));
}

/**
 * Poêle à granulés : la configuration ne vise que des poêles à pellets, ou la qualification du projet le dit.
 * @param {{ appareils?: string[]|null, combustibles?: string[]|null }|null|undefined} configuration
 * @param {{ appareil?: string|null, combustible?: string|null }|null|undefined} criteres
 */
export function estPoeleAGranules(configuration, criteres) {
  if (criteres?.combustible === 'pellets' && criteres?.appareil === 'poele_cuisiniere') return true;
  const app = configuration?.appareils || []; const comb = configuration?.combustibles || [];
  return app.length > 0 && comb.length > 0 && app.every((a) => a === 'poele_cuisiniere') && comb.every((c) => c === 'pellets');
}

/**
 * Diamètres proposés : ceux du gabarit, bornés par la gamme concentrique et par l'appareil. Une borne qui ne
 * laisserait rien n'est pas appliquée (jamais un choix vide).
 * @param {number[]} choix diamètres du gabarit
 * @param {{ concentrique: boolean, poeleGranules: boolean }} nature
 * @returns {number[]}
 */
export function diametresProposes(choix, { concentrique, poeleGranules }) {
  let liste = [...choix];
  for (const borne of [concentrique ? DIAMETRES_PLA : null, poeleGranules ? DIAMETRES_POELE_GRANULES : null]) {
    if (!borne) continue;
    const reste = liste.filter((d) => borne.includes(d));
    if (reste.length) liste = reste;
  }
  return liste;
}

/**
 * Gabarit ajusté à la configuration : diamètres proposés, libellé du raccordement, et `raccordement`
 * ('concentrique' | 'simple_paroi') que le calcul reporte dans la géométrie (la coupe le dessine).
 * Le gabarit reçu n'est pas modifié.
 * @param {{ troncons: Array<{ type: string, libelle: string, parametres: object[] }> }|null|undefined} gabarit
 * @param {{ configuration?: object|null, composants?: object[]|null, criteres?: object|null }} contexte
 */
export function gabaritPourConfiguration(gabaritRecu, { configuration = null, composants = null, criteres = null } = {}) {
  if (!gabaritRecu?.troncons) return gabaritRecu;
  // Tubage : la section du boisseau peut être hors des six standard (boisseau.js).
  const gabarit = avecBoisseauSurMesure(gabaritRecu);
  const concentrique = raccordementConcentrique(composants);
  const nature = { concentrique, poeleGranules: estPoeleAGranules(configuration, criteres) };
  const troncons = gabarit.troncons.map((t) => {
    const libelle = concentrique && t.type === 'raccordement_sp' ? 'Raccordement concentrique' : t.libelle;
    const parametres = (t.parametres || []).map((p) => {
      if (p.cle !== 'diametre' || !Array.isArray(p.choix)) return p;
      const choix = diametresProposes(p.choix, nature);
      return { ...p, choix, defaut: choix.includes(p.defaut) ? p.defaut : choix[0] };
    });
    return { ...t, libelle, parametres };
  });
  return { ...gabarit, troncons, raccordement: concentrique ? 'concentrique' : 'simple_paroi' };
}
