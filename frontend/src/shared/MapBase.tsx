import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { GeoPoint } from './api';
import { INDIA_CENTER, INDIA_ZOOM } from './geo';
import { useLocalStorage } from './hooks';
import { GOOGLE_KEY, GoogleTiles, forgetGoogleSessions, useGoogleSession } from './googleTiles';
import { iconSvg } from './Icon';
import { attachRotation } from './rotation';

// CARTO Voyager basemap (OpenStreetMap data): street names, house-level detail and landmarks across India,
// at retina resolution. With VITE_CARTO_API_KEY (frontend/.env.local, never committed) the keyed endpoint is
// used; without it the public one, so the app works out of the box.
// Note: any tile key ends up in the browser bundle and requests; restrict it by domain in the CARTO console.
const CARTO_KEY = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim();
const CARTO_PUBLIC = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
export const TILE_URL = CARTO_KEY
  ? `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_KEY)}`
  : CARTO_PUBLIC;
const CARTO_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

/**
 * Street maps in order of preference. If one keeps failing (a refused key, quota, a blocked server), the map
 * moves to the next by itself, so it never stays blank: keyed CARTO, public CARTO, then OpenStreetMap.
 */
const STREET_SOURCES = [
  ...(CARTO_KEY ? [{ id: 'carto-key', url: TILE_URL, subdomains: 'abcd', attribution: CARTO_ATTRIBUTION, native: 19 }] : []),
  { id: 'carto', url: CARTO_PUBLIC, subdomains: 'abcd', attribution: CARTO_ATTRIBUTION, native: 19 },
  { id: 'osm', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', subdomains: 'abc',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', native: 19 },
];

/** Leaflet tile events for a source: after 4 failed tiles and none loaded, the source counts as broken. */
function useTileHealth(onBroken: (id: string) => void) {
  const counts = useRef(new Map<string, { ok: number; bad: number; done?: boolean }>());
  return (id: string) => {
    const c = () => counts.current.get(id) ?? counts.current.set(id, { ok: 0, bad: 0 }).get(id)!;
    return {
      tileload: () => { c().ok++; },
      tileerror: () => {
        const x = c();
        if (++x.bad >= 4 && x.ok === 0 && !x.done) {
          x.done = true;
          console.warn(`Map tiles from ${id} are failing; switching to the next map source`);
          onBroken(id);
        }
      },
    };
  };
}

// Satellite: Esri World Imagery (sub-metre aerial/satellite photos for Indian cities), with Esri's road and
// place-name overlays so streets and localities stay readable. VITE_SATELLITE_TILE_URL overrides the imagery
// (e.g. a MapTiler or Mapbox satellite URL with your own key, kept in frontend/.env.local).
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
export const SATELLITE_URL = (import.meta.env.VITE_SATELLITE_TILE_URL as string | undefined)
  || `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`;
const ROADS_URL = `${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`;
const LABELS_URL = `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`;
const ESRI_ATTRIBUTION = 'Imagery &copy; <a href="https://www.esri.com">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community';

// With VITE_GOOGLE_MAPS_API_KEY (in .env.local, never committed) both styles come from Google Maps instead,
// falling back to the maps above if Google refuses the key.

export type MapStyle = 'satellite' | 'streets';

/** Satellite or street map, remembered per browser; the street map by default. */
export function useMapStyle() {
  return useLocalStorage<MapStyle>('safar.mapStyle2', () => 'streets');
}

/** `rotatable`: the map can turn (heading-up navigation, see rotation.ts); north stays up otherwise. */
export function MapBase(props: { children?: ReactNode; center?: GeoPoint; zoom?: number; className?: string; rotatable?: boolean }) {
  return props.rotatable ? <RotatingMap {...props} /> : <MapView {...props} />;
}

/**
 * The map inside a frame, as a square the size of the frame's diagonal (so it covers the frame at any angle)
 * that rotation.ts turns. The square follows the frame's size.
 */
function RotatingMap({ className, ...props }: { children?: ReactNode; center?: GeoPoint; zoom?: number; className?: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const rotor = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>();
  useLayoutEffect(() => {
    const el = frame.current!;
    const measure = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const d = size ? Math.ceil(Math.hypot(size.w, size.h)) + 2 : 0;
  return (
    <div ref={frame} className={`map-frame ${className ?? ''}`}>
      <div ref={rotor} className="map-rotor"
           style={size ? { width: d, height: d, left: (size.w - d) / 2, top: (size.h - d) / 2 } : { inset: 0 }}>
        {size && (
          <MapView {...props}>
            <RotationBinding rotor={rotor} frame={frame} size={d} />
            {props.children}
          </MapView>
        )}
      </div>
    </div>
  );
}

function RotationBinding({ rotor, frame, size }: { rotor: React.RefObject<HTMLDivElement>; frame: React.RefObject<HTMLDivElement>; size: number }) {
  const map = useMap();
  useEffect(() => attachRotation(map, rotor.current!, frame.current!), [map, rotor, frame]);
  // Keep the centre where it is when the frame changes size.
  useEffect(() => { map.invalidateSize({ animate: false }); }, [map, size]);
  return null;
}

function MapView({ children, center = INDIA_CENTER, zoom = INDIA_ZOOM, className }: {
  children?: ReactNode; center?: GeoPoint; zoom?: number; className?: string;
}) {
  const [style, setStyle] = useMapStyle();
  const kind = style === 'satellite' ? 'satellite' : 'roadmap';
  const google = useGoogleSession(kind);
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  const health = useTileHealth((id) => {
    if (id.startsWith('google')) forgetGoogleSessions();
    setBroken((b) => new Set(b).add(id));
  });
  const useGoogle = GOOGLE_KEY && google !== 'failed' && !broken.has(`google-${kind}`);
  const street = useMemo(() => STREET_SOURCES.find((x) => !broken.has(x.id)) ?? STREET_SOURCES[STREET_SOURCES.length - 1], [broken]);
  return (
    <MapContainer center={[center.lat, center.lon]} zoom={zoom} className={`map map-${style} ${className ?? ''}`}
                  zoomControl={false} attributionControl maxZoom={21} minZoom={4}
                  maxBounds={[[2, 60], [40, 105]]} maxBoundsViscosity={0.8}>
      {useGoogle ? (
        google !== 'loading' && <GoogleTiles kind={kind} session={google} eventHandlers={health(`google-${kind}`)} />
      ) : style === 'satellite' ? (
        <>
          {/* Imagery is native to zoom 19 almost everywhere in India; closer zooms enlarge it. */}
          <TileLayer key="sat" url={SATELLITE_URL} attribution={ESRI_ATTRIBUTION} maxNativeZoom={19} maxZoom={21} />
          <TileLayer key="roads" url={ROADS_URL} maxNativeZoom={19} maxZoom={21} opacity={0.9} />
          <TileLayer key="labels" url={LABELS_URL} maxNativeZoom={19} maxZoom={21} />
        </>
      ) : (
        <TileLayer
          key={street.id}
          url={street.url}
          attribution={street.attribution}
          subdomains={street.subdomains}
          maxNativeZoom={street.native}
          maxZoom={21}
          detectRetina={false}
          eventHandlers={health(street.id)}
        />
      )}
      <StyleToggle style={style} onChange={setStyle} />
      <ZoomBottomRight />
      {children}
    </MapContainer>
  );
}

/** Map / Satellite switch, bottom-left on the map. */
function StyleToggle({ style, onChange }: { style: MapStyle; onChange: (s: MapStyle) => void }) {
  const map = useMap();
  const btn = useRef<HTMLButtonElement>();
  const handler = useRef(onChange);
  handler.current = onChange;
  useEffect(() => {
    const Control = L.Control.extend({
      onAdd() {
        const b = L.DomUtil.create('button', 'map-style-btn') as HTMLButtonElement;
        b.type = 'button';
        L.DomEvent.disableClickPropagation(b);
        b.addEventListener('click', () => handler.current(b.dataset.next as MapStyle));
        btn.current = b;
        return b;
      },
    });
    const c = new Control({ position: 'bottomleft' }).addTo(map);
    return () => { c.remove(); };
  }, [map]);
  useEffect(() => {
    const b = btn.current;
    if (!b) return;
    const next: MapStyle = style === 'satellite' ? 'streets' : 'satellite';
    b.dataset.next = next;
    b.innerHTML = next === 'satellite' ? `${iconSvg('globe', 15)}<span>Satellite</span>` : `${iconSvg('map', 15)}<span>Map</span>`;
    b.title = next === 'satellite' ? 'Show satellite imagery' : 'Show the street map';
  }, [style]);
  return null;
}

function ZoomBottomRight() {
  const map = useMap();
  useEffect(() => {
    const z = L.control.zoom({ position: 'bottomright' }).addTo(map);
    return () => { z.remove(); };
  }, [map]);
  return null;
}

export function MapClick({ onClick }: { onClick: (p: GeoPoint) => void }) {
  useMapEvents({ click: (e) => onClick({ lat: e.latlng.lat, lon: e.latlng.lng }) });
  return null;
}

/**
 * Re-frames the map when the key changes (e.g. a new trip), not on every position update.
 * Not animated: a fitBounds issued while a previous setView is still animating gets overridden.
 */
export function FitTo({ points, frameKey }: { points: GeoPoint[]; frameKey: string }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView([points[0].lat, points[0].lon], Math.max(map.getZoom(), 16), { animate: false });
    } else {
      map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])), { padding: [60, 60], maxZoom: 17, animate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey, map]);
  return null;
}

/** Moves the map to a place when `target` changes (e.g. a city picked from a list). */
export function FlyTo({ target, zoom = 12 }: { target: GeoPoint | null | undefined; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.setView([target.lat, target.lon], zoom, { animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.lat, target?.lon, map]);
  return null;
}
