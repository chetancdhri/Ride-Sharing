import type { GeoPoint } from './api';

export const CITY = 'Bengaluru';
export const CITY_CENTER: GeoPoint = { lat: 12.9716, lon: 77.5946 };

export const PLACES: GeoPoint[] = [
  { label: 'MG Road Metro Station', lat: 12.9755, lon: 77.6068 },
  { label: 'Majestic (Kempegowda Bus Station)', lat: 12.9772, lon: 77.5713 },
  { label: 'Koramangala 5th Block', lat: 12.9352, lon: 77.6245 },
  { label: 'Indiranagar 100 Feet Road', lat: 12.9719, lon: 77.6412 },
  { label: 'Jayanagar 4th Block', lat: 12.9250, lon: 77.5838 },
  { label: 'Malleshwaram 8th Cross', lat: 13.0031, lon: 77.5703 },
  { label: 'Lalbagh Botanical Garden', lat: 12.9507, lon: 77.5848 },
  { label: 'Cubbon Park', lat: 12.9763, lon: 77.5929 },
  { label: 'Bangalore Palace', lat: 12.9987, lon: 77.5920 },
  { label: 'Shivajinagar', lat: 12.9857, lon: 77.6057 },
  { label: 'HSR Layout Sector 2', lat: 12.9116, lon: 77.6474 },
  { label: 'Commercial Street', lat: 12.9822, lon: 77.6083 },
];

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

/** Name of a point: its own label, else the nearest known place, else "near X", else coordinates. */
export function placeName(p: GeoPoint): string {
  if (p.label) return p.label;
  let best: GeoPoint | undefined;
  let bestKm = Infinity;
  for (const x of PLACES) {
    const km = haversineKm(x, p);
    if (km < bestKm) { best = x; bestKm = km; }
  }
  if (best && bestKm < 0.25) return best.label!;
  if (best && bestKm < 2) return `Near ${best.label}`;
  return `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
}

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
