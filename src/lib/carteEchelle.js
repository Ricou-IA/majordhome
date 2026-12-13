/**
 * Cartes Mapbox sous l'échelle d'écran (cf. echelleEcran.js).
 *
 * Mapbox mesure son cadre à l'écran (`getBoundingClientRect`) et ne corrige que les `transform`,
 * pas le `zoom` CSS : sous l'échelle à 75 %, la carte ne remplissait que les trois quarts de son
 * cadre et les repères HTML étaient décalés (constaté en production le 2026-12-13).
 * `offsetWidth` / `offsetHeight` sont hors échelle : la carte se dessine alors à la taille de son
 * cadre et suit l'échelle comme le reste de la page. Les clics étaient déjà justes (Mapbox les
 * rapporte à `offsetWidth`).
 *
 * Tout fichier qui crée une carte importe ce module (`import '@/lib/carteEchelle';`).
 */
import mapboxgl from 'mapbox-gl';
import { echelleCourante } from './echelleEcran.js';

const proto = mapboxgl?.Map?.prototype;
const dOrigine = proto?._updateContainerDimensions;

if (typeof dOrigine === 'function' && !proto.__mdhEchelle) {
  proto.__mdhEchelle = true;
  proto._updateContainerDimensions = function mesureHorsEchelle() {
    if (echelleCourante() === 1 || !this._container) return dOrigine.call(this);
    this._containerWidth = this._container.offsetWidth || 400;
    this._containerHeight = this._container.offsetHeight || 300;
    return undefined;
  };
}
