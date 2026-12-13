/**
 * ClientLocationMap.jsx — Carte de l'adresse du client (fiche client, onglet Infos)
 * ============================================================================
 * Deux repères : le client (bleu) et le siège de l'org (ardoise, réglage
 * Organisation → Territoire). Zoom +/− via NavigationControl.
 *
 * Position du client, dans l'ordre :
 *  1. coordonnées ENREGISTRÉES (géocodage serveur / saisie BAN), tant que
 *     l'adresse affichée est celle enregistrée ;
 *  2. sinon (adresse modifiée, ou jamais géocodée) : estimation BAN en direct
 *     de l'adresse saisie, puis repli sur la commune — toujours signalée
 *     comme estimée, rien n'est écrit en base.
 *
 * Route siège → client : 1 appel Mapbox Directions (même service que la feuille
 * de route), en cache 24 h par couple de coordonnées — rien en base (conditions
 * Mapbox sur le stockage + départ variable). Repli vol d'oiseau signalé.
 * ============================================================================
 */

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import mapboxgl from 'mapbox-gl';
import '@/lib/carteEchelle';
import 'mapbox-gl/dist/mapbox-gl.css';
import { Loader2 } from 'lucide-react';
import { MAPBOX_CONFIG } from '@/lib/mapbox';
import { haversineKm } from '@/lib/sectorClustering';
import { geocodeAddress, geocodeCommune } from '@services/geocoding.service';
import { feuilleDeRouteService } from '@services/feuilleDeRoute.service';
import { appointmentKeys } from '@hooks/cacheKeys';
import { useAuth } from '@contexts/AuthContext';
import { cleItineraire, decoderPolyline, formatDureeRoute, formatKm } from '@/lib/feuilleDeRoute';

const JOUR_MS = 24 * 60 * 60 * 1000;
const ROUTE_COLOR = '#2563eb';

const CLIENT_COLOR = '#2563eb'; // bleu
const SIEGE_COLOR = '#475569'; // ardoise — palette deutan, jamais rouge/vert

/** Racine positionnée par Mapbox + pastille stylée (ne jamais toucher style.transform de la racine). */
function markerElement(color, title) {
  const root = document.createElement('div');
  root.title = title;
  const dot = document.createElement('div');
  dot.style.cssText = `width:16px;height:16px;border-radius:9999px;background:${color};`
    + 'border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)';
  root.appendChild(dot);
  return root;
}

function coordOk(lat, lng) {
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null;
}

/**
 * Position du client : enregistrée si l'adresse n'a pas bougé, sinon estimée en direct.
 * @returns {{ point: {lat:number,lng:number}|null, source: 'enregistree'|'adresse'|'commune'|'introuvable'|null, isLoading: boolean }}
 */
function useClientPoint({ saved, savedAddress, address, postalCode, city }) {
  const memeAdresse = savedAddress
    && savedAddress.address === address && savedAddress.postalCode === postalCode && savedAddress.city === city;
  const enregistree = memeAdresse && coordOk(saved?.lat, saved?.lng)
    ? { lat: Number(saved.lat), lng: Number(saved.lng) } : null;
  const [estime, setEstime] = useState({ cle: null, point: null, source: null });
  const cle = `${address}|${postalCode}|${city}`;

  useEffect(() => {
    if (enregistree) return undefined;
    if (!`${address}${postalCode}${city}`.trim()) return undefined;
    let annule = false;
    const t = setTimeout(async () => {
      const a = await geocodeAddress(address, postalCode, city);
      if (annule) return;
      if (a) { setEstime({ cle, point: { lat: a.lat, lng: a.lng }, source: 'adresse' }); return; }
      const c = await geocodeCommune(postalCode, city);
      if (annule) return;
      setEstime({ cle, point: c ? { lat: c.lat, lng: c.lng } : null, source: c ? 'commune' : 'introuvable' });
    }, 600);
    return () => { annule = true; clearTimeout(t); };
  }, [enregistree === null, cle]); // eslint-disable-line react-hooks/exhaustive-deps

  if (enregistree) return { point: enregistree, source: 'enregistree', isLoading: false };
  if (!`${address}${postalCode}${city}`.trim()) return { point: null, source: null, isLoading: false };
  if (estime.cle !== cle) return { point: null, source: null, isLoading: true };
  return { point: estime.point, source: estime.source, isLoading: false };
}

const LEGENDE_SOURCE = {
  enregistree: null,
  adresse: 'Position estimée d’après l’adresse saisie (non enregistrée).',
  commune: 'Adresse introuvable : point placé au centre de la commune.',
  introuvable: 'Adresse et commune introuvables.',
};

/**
 * @param {object} props
 * @param {{lat:any,lng:any}|null} props.saved           coordonnées enregistrées du client
 * @param {{address:string,postalCode:string,city:string}|null} props.savedAddress  adresse enregistrée
 * @param {string} props.address
 * @param {string} props.postalCode
 * @param {string} props.city
 * @param {{lat:number,lng:number,label:string}|null} props.siege  getOrgHeadquarters(settings)
 * @param {string} [props.mapHeight]  classe de hauteur EXPLICITE de la carte (Mapbox a besoin d'une hauteur définie)
 * @param {Function} [props.onCorrigerAdresse]  geste proposé à côté d'une position estimée ou approchée
 *   (« Corriger l'adresse » : champ d'adresse, panneau Modifier). Sans lui, la phrase « position
 *   estimée » n'est pas affichée (brief UX P1-10 : jamais un message sans geste à côté).
 */
export function ClientLocationMap({ saved, savedAddress, address, postalCode, city, siege, mapHeight = 'h-[300px]', onCorrigerAdresse = null }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  // Carte dont le style est chargé (instance) : déclenche le tracé de la route.
  const [carteChargee, setCarteChargee] = useState(null);
  const { organization } = useAuth();
  const { point, source, isLoading } = useClientPoint({ saved, savedAddress, address, postalCode, city });

  const points = point && siege
    ? [{ lat: Number(siege.lat), lng: Number(siege.lng) }, { lat: point.lat, lng: point.lng }]
    : [];
  const routeQuery = useQuery({
    queryKey: appointmentKeys.routeLegs(organization?.id, cleItineraire(points)),
    queryFn: async () => (await feuilleDeRouteService.calculerTroncons(points)).data,
    enabled: !!organization?.id && points.length === 2,
    staleTime: JOUR_MS,
    gcTime: JOUR_MS,
  });
  const route = routeQuery.data || null;
  const geometry = route?.geometry || null;

  useEffect(() => {
    if (!containerRef.current || !MAPBOX_CONFIG.accessToken) return undefined;
    if (!point && !siege) return undefined;
    mapboxgl.accessToken = MAPBOX_CONFIG.accessToken;
    const centre = point || siege;
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: [centre.lng, centre.lat],
      zoom: 11,
    });
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');

    const bounds = new mapboxgl.LngLatBounds();
    if (siege) {
      new mapboxgl.Marker({ element: markerElement(SIEGE_COLOR, siege.label) })
        .setLngLat([siege.lng, siege.lat]).addTo(map);
      bounds.extend([siege.lng, siege.lat]);
    }
    if (point) {
      new mapboxgl.Marker({ element: markerElement(CLIENT_COLOR, 'Client') })
        .setLngLat([point.lng, point.lat]).addTo(map);
      bounds.extend([point.lng, point.lat]);
    }
    if (point && siege) map.fitBounds(bounds, { padding: 48, maxZoom: 13, duration: 0 });
    mapRef.current = map;
    map.once('load', () => setCarteChargee(map));
    return () => { mapRef.current = null; map.remove(); };
  }, [point?.lat, point?.lng, siege?.lat, siege?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tracé de la route, posé quand la carte est chargée ET la réponse arrivée (ordre libre).
  useEffect(() => {
    const map = carteChargee;
    const coords = decoderPolyline(geometry);
    if (!map || map !== mapRef.current || coords.length < 2) return undefined;
    if (!map.getSource('route')) {
      map.addSource('route', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: coords } } });
      map.addLayer({
        id: 'route', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ROUTE_COLOR, 'line-width': 4, 'line-opacity': 0.7 },
      });
    }
    return () => {
      if (mapRef.current === map && map.getLayer('route')) { map.removeLayer('route'); map.removeSource('route'); }
    };
  }, [carteChargee, geometry]);

  if (!MAPBOX_CONFIG.accessToken) {
    return <p className="text-xs text-secondary-500">Carte indisponible (jeton Mapbox absent).</p>;
  }

  const km = point && siege ? Math.round(haversineKm(point, siege)) : null;
  const legende = source && (onCorrigerAdresse || source !== 'adresse') ? LEGENDE_SOURCE[source] : null;

  return (
    <div className="flex h-full flex-col gap-2">
      <div className={`relative ${mapHeight} overflow-hidden rounded-lg border border-secondary-200 bg-secondary-50`}>
        {/* Pas d'`absolute` ici : la classe .mapboxgl-map force position:relative → hauteur nulle. */}
        <div ref={containerRef} className="h-full w-full" />
        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-secondary-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Localisation…
          </div>
        )}
        {!isLoading && !point && !siege && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-secondary-500">
            Saisissez une adresse pour la voir sur la carte.
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: CLIENT_COLOR }} /> Client
        </span>
        {siege && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: SIEGE_COLOR }} /> {siege.label}
          </span>
        )}
        {route?.troncons?.[0] && !route.estime ? (
          <span className="font-medium text-secondary-800">
            {formatDureeRoute(route.troncons[0].minutes)} · {formatKm(route.troncons[0].km)} par la route
          </span>
        ) : km !== null && (
          <span>
            {km} km à vol d’oiseau
            {route?.estime && <span className="text-amber-700"> (calcul routier indisponible)</span>}
          </span>
        )}
      </div>
      {legende && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-amber-700">
          <span>{legende}</span>
          {onCorrigerAdresse && (
            <button type="button" onClick={onCorrigerAdresse} className="font-medium text-primary-700 underline">Corriger l&apos;adresse</button>
          )}
        </p>
      )}
      {!siege && (
        <p className="text-xs text-secondary-500">Siège non configuré (Réglages → Organisation → Territoire).</p>
      )}
    </div>
  );
}

export default ClientLocationMap;
