import { useEffect, type ReactNode } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { GeoPoint } from './api';
import { INDIA_CENTER, INDIA_ZOOM } from './geo';

// CARTO Voyager basemap (OpenStreetMap data): street names, house-level detail and landmarks across India,
// at retina resolution. With VITE_CARTO_API_KEY (frontend/.env.local, never committed) the keyed endpoint is
// used; without it the public one, so the app works out of the box.
// Note: any tile key ends up in the browser bundle and requests; restrict it by domain in the CARTO console.
const CARTO_KEY = import.meta.env.VITE_CARTO_API_KEY as string | undefined;
export const TILE_URL = CARTO_KEY
  ? `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_KEY)}`
  : 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

export function MapBase({ children, center = INDIA_CENTER, zoom = INDIA_ZOOM, className }: {
  children?: ReactNode; center?: GeoPoint; zoom?: number; className?: string;
}) {
  return (
    <MapContainer center={[center.lat, center.lon]} zoom={zoom} className={`map ${className ?? ''}`}
                  zoomControl={false} attributionControl maxZoom={20} minZoom={4}
                  maxBounds={[[2, 60], [40, 105]]} maxBoundsViscosity={0.8}>
      <TileLayer
        url={TILE_URL}
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
        subdomains="abcd"
        maxNativeZoom={19}
        maxZoom={20}
        detectRetina={false}
      />
      <ZoomBottomRight />
      {children}
    </MapContainer>
  );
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
