import type { GeoPoint } from './api';

export const CITY_CENTER: GeoPoint = { lat: 12.9716, lon: 77.5946 }; // Bangalore

export const PLACES: { name: string; point: GeoPoint }[] = [
  { name: 'MG Road', point: { lat: 12.9750, lon: 77.6060 } },
  { name: 'Indiranagar', point: { lat: 12.9784, lon: 77.6408 } },
  { name: 'Koramangala', point: { lat: 12.9352, lon: 77.6245 } },
  { name: 'Jayanagar', point: { lat: 12.9299, lon: 77.5826 } },
  { name: 'Malleshwaram', point: { lat: 13.0035, lon: 77.5710 } },
  { name: 'Cubbon Park', point: { lat: 12.9763, lon: 77.5929 } },
  { name: 'HSR Layout', point: { lat: 12.9116, lon: 77.6474 } },
];

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** Moves from `from` towards `to` by at most `stepKm`. */
export function stepTowards(from: GeoPoint, to: GeoPoint, stepKm: number): GeoPoint {
  const d = haversineKm(from, to);
  if (d <= stepKm || d === 0) return { ...to };
  const f = stepKm / d;
  return { lat: from.lat + (to.lat - from.lat) * f, lon: from.lon + (to.lon - from.lon) * f };
}

/** Point at `km` from `p` in direction `bearingDeg` (flat-earth approximation, fine at city scale). */
export function offset(p: GeoPoint, km: number, bearingDeg: number): GeoPoint {
  const b = (bearingDeg * Math.PI) / 180;
  const dLat = (km * Math.cos(b)) / 110.574;
  const dLon = (km * Math.sin(b)) / (111.32 * Math.cos((p.lat * Math.PI) / 180));
  return { lat: p.lat + dLat, lon: p.lon + dLon };
}

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Geohash -> [[south, west], [north, east]] for drawing surge zones. */
export function geohashBounds(hash: string): [[number, number], [number, number]] {
  let even = true;
  let latMin = -90, latMax = 90, lonMin = -180, lonMax = 180;
  for (const c of hash) {
    const idx = BASE32.indexOf(c);
    for (let bit = 4; bit >= 0; bit--) {
      const on = (idx >> bit) & 1;
      if (even) {
        const mid = (lonMin + lonMax) / 2;
        if (on) lonMin = mid; else lonMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (on) latMin = mid; else latMax = mid;
      }
      even = !even;
    }
  }
  return [[latMin, lonMin], [latMax, lonMax]];
}

export const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);
export const fmtMoney = (amount: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
export const fmtPoint = (p: GeoPoint) => `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
