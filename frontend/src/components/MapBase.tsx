import { useEffect, type ReactNode } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { GeoPoint } from '../api';
import { CITY_CENTER } from '../geo';

export function MapBase({ children, center = CITY_CENTER, zoom = 13, className }: {
  children?: ReactNode; center?: GeoPoint; zoom?: number; className?: string;
}) {
  return (
    <MapContainer center={[center.lat, center.lon]} zoom={zoom} className={`map ${className ?? ''}`}
                  zoomControl={false} attributionControl>
      <TileLayer
        url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
        subdomains="abcd"
        maxZoom={19}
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
      map.setView([points[0].lat, points[0].lon], Math.max(map.getZoom(), 14), { animate: false });
    } else {
      map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])), { padding: [60, 60], maxZoom: 15, animate: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey, map]);
  return null;
}
