import type { GeoPoint } from './api';

/** Centre of India, for the first view before we know where the user is. */
export const INDIA_CENTER: GeoPoint = { lat: 22.6, lon: 79.0 };
export const INDIA_ZOOM = 5;

/** India's bounding box (the service area). */
/** Longest ride (straight line), as the backend enforces. */
export const MAX_TRIP_KM = 150;

export const inIndia = (p: GeoPoint) => p.lat >= 6.5 && p.lat <= 37.1 && p.lon >= 68.1 && p.lon <= 97.5;

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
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

/** What to call a point: its place name, else its coordinates (6 decimals = 10 cm). */
export function placeName(p: GeoPoint): string {
  return p.label || `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
}

/** Second line under a place name: the street, area, city, state. */
export const placeDetail = (p: GeoPoint) => p.address ?? '';

export const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
/** Indian rupees, whole units, Indian digit grouping: ₹1,23,456. */
export const fmtMoney = (amount: number) => INR.format(Math.round(amount));

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Rough pickup ETA from straight-line distance at city traffic speed, plus a minute to get going. */
export const etaMinutes = (km: number, speedKmh = 20) => Math.max(1, Math.ceil((km / speedKmh) * 60) + 1);
