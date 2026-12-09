// Fares, pricing zones and the simulated fleet for the browser-only demo (mirrors pricing-service and the
// simulator: Indian tariffs, geohash zones, drivers placed around wherever people book).
import type { GeoPoint, VehicleType, ZoneStats } from '../shared/api';
import { haversineKm, nearestCity, offset } from './geo';
import { isTerminal, type DemoDriver, type DemoState, type DemoTrip } from './store';

export const TYPES: VehicleType[] = ['BIKE', 'AUTO', 'CAB', 'SEDAN'];

/** pricing-service tariffs (₹): base, per km, per minute, minimum. */
const RATES: Record<VehicleType, { base: number; km: number; min: number; floor: number }> = {
  BIKE: { base: 20, km: 7, min: 1.0, floor: 30 },
  AUTO: { base: 30, km: 15, min: 1.5, floor: 40 },
  CAB: { base: 50, km: 14, min: 2.0, floor: 100 },
  SEDAN: { base: 70, km: 18, min: 2.5, floor: 140 },
};

export function fare(type: VehicleType, km: number, minutes: number, surge: number) {
  const r = RATES[type];
  const base = Math.max(r.floor, r.base + r.km * km + r.min * Math.max(1, minutes));
  return { baseFare: Math.round(base), totalFare: Math.round(base * surge) };
}

const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
/** Geohash of a point (precision 5 ≈ 5 km cells, the pricing zones). */
export function geohash(lat: number, lon: number, precision = 5): string {
  let latR = [-90, 90], lonR = [-180, 180], bit = 0, ch = 0, even = true, out = '';
  while (out.length < precision) {
    const r = even ? lonR : latR, v = even ? lon : lat, mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch |= 1 << (4 - bit); r[0] = mid; } else r[1] = mid;
    even = !even;
    if (++bit === 5) { out += B32[ch]; bit = 0; ch = 0; }
  }
  return out;
}

/** Demand (waiting requests) and supply (free drivers) per zone and vehicle type, with the surge they give. */
export function zones(s: DemoState): ZoneStats[] {
  const now = new Date().toISOString();
  const cells = new Map<string, ZoneStats>();
  const cell = (lat: number, lon: number, type: VehicleType) => {
    const g = geohash(lat, lon);
    const k = `${type}:${g}`;
    let z = cells.get(k);
    if (!z) cells.set(k, z = { zone: k, vehicleType: type, geohash: g, demand: 0, supply: 0, surgeMultiplier: 1, computedAt: now });
    return z;
  };
  for (const d of Object.values(s.drivers)) if (d.status === 'AVAILABLE') cell(d.lat, d.lon, d.vehicleType).supply++;
  const recent = Date.now() - 10 * 60_000;
  for (const t of Object.values(s.trips)) {
    if (Date.parse(t.createdAt) > recent && (!isTerminal(t) || t.status === 'NO_DRIVER_FOUND')) cell(t.pickup.lat, t.pickup.lon, t.vehicleType).demand++;
  }
  for (const z of cells.values()) {
    const ratio = z.demand / Math.max(1, z.supply);
    z.surgeMultiplier = Math.round(Math.min(3, Math.max(1, 1 + (ratio - 1) * 0.5)) * 10) / 10;
  }
  return [...cells.values()];
}

export const surgeAt = (s: DemoState, p: GeoPoint, type: VehicleType) =>
  zones(s).find((z) => z.zone === `${type}:${geohash(p.lat, p.lon)}`)?.surgeMultiplier ?? 1;

const FIRST = ['Ramesh', 'Suresh', 'Amit', 'Vikram', 'Rahul', 'Imran', 'Arjun', 'Karthik', 'Manoj', 'Sanjay', 'Deepak', 'Ravi',
  'Anil', 'Prakash', 'Mahesh', 'Farhan', 'Gurpreet', 'Joseph', 'Sunil', 'Ajay', 'Priya', 'Lakshmi', 'Kavya', 'Neha'];
const LAST = ['Kumar', 'Sharma', 'Patil', 'Reddy', 'Singh', 'Khan', 'Iyer', 'Nair', 'Yadav', 'Gupta', 'Das', 'Joshi', 'Pillai', 'Shaikh'];
const STATE_CODE: Record<string, string> = {
  Maharashtra: 'MH', Karnataka: 'KA', Delhi: 'DL', Telangana: 'TS', 'Tamil Nadu': 'TN', 'West Bengal': 'WB', Gujarat: 'GJ',
  Rajasthan: 'RJ', 'Uttar Pradesh': 'UP', Kerala: 'KL', Punjab: 'PB', Haryana: 'HR', 'Madhya Pradesh': 'MP', Bihar: 'BR',
  Odisha: 'OD', 'Andhra Pradesh': 'AP', Assam: 'AS', Chandigarh: 'CH', Goa: 'GA', Jharkhand: 'JH', Chhattisgarh: 'CG',
  Uttarakhand: 'UK', 'Himachal Pradesh': 'HP', 'Jammu and Kashmir': 'JK', Puducherry: 'PY', Tripura: 'TR', Meghalaya: 'ML',
  Manipur: 'MN', Mizoram: 'MZ', Nagaland: 'NL', Sikkim: 'SK', 'Arunachal Pradesh': 'AR',
};
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ';

function plate(p: GeoPoint) {
  const code = STATE_CODE[nearestCity(p).state] ?? 'DL';
  const n = (k: number) => String(Math.floor(Math.random() * 10 ** k)).padStart(k, '0');
  return `${code} ${n(2)} ${pick([...LETTERS])}${pick([...LETTERS])} ${n(4)}`;
}

let seq = 0;
function bot(type: VehicleType, at: GeoPoint): DemoDriver {
  return {
    id: `sim-${type.toLowerCase()}-${Date.now().toString(36)}${(seq++).toString(36)}`, vehicleType: type, status: 'AVAILABLE',
    lat: at.lat, lon: at.lon, rating: Math.round((4.4 + Math.random() * 0.55) * 10) / 10, lastSeen: Date.now(), currentTrip: null,
    name: `${pick(FIRST)} ${pick(LAST)}`, vehicleNumber: plate(at), bot: true,
  };
}

/**
 * Makes sure there are a few free simulated drivers of each type around `p` (within ~2.5 km), so any city in
 * India has a fleet the moment someone looks there. Caps the fleet so the demo's storage stays small.
 */
export function ensureFleet(s: DemoState, p: GeoPoint, types: VehicleType[] = TYPES, want = 5) {
  for (const type of types) {
    const near = Object.values(s.drivers).filter((d) => d.bot && d.vehicleType === type && d.status === 'AVAILABLE'
      && haversineKm(p, d) < 2.5).length;
    for (let i = near; i < want; i++) {
      const d = bot(type, offset(p, 250 + Math.random() * 2000, Math.random() * 360));
      s.drivers[d.id] = d;
    }
  }
  const bots = Object.values(s.drivers).filter((d) => d.bot && d.status === 'AVAILABLE');
  if (bots.length > 160) {
    bots.sort((a, b) => haversineKm(p, b) - haversineKm(p, a)).slice(0, bots.length - 160).forEach((d) => delete s.drivers[d.id]);
  }
}

const HISTORY: [string, number, number, string, number, number][] = [
  ['Koregaon Park', 18.5362, 73.8940, 'Pune Junction', 18.5286, 73.8742],
  ['Hinjewadi Phase 1', 18.5913, 73.7389, 'Baner', 18.5590, 73.7868],
  ['Viman Nagar', 18.5679, 73.9143, 'Pune Airport', 18.5793, 73.9089],
  ['Indiranagar', 12.9784, 77.6408, 'MG Road', 12.9756, 77.6067],
  ['Koramangala', 12.9352, 77.6245, 'HSR Layout', 12.9116, 77.6474],
  ['Whitefield', 12.9698, 77.7500, 'Kempegowda Airport', 13.1986, 77.7066],
  ['Bandra West', 19.0596, 72.8295, 'Lower Parel', 18.9984, 72.8301],
  ['Andheri East', 19.1136, 72.8697, 'Powai', 19.1176, 72.9060],
  ['Connaught Place', 28.6315, 77.2167, 'Hauz Khas', 28.5494, 77.2001],
];

/**
 * A first visit starts with a week of finished rides in a few cities, so the operations console and the
 * partner earnings have something to show.
 */
export function seedHistory(s: DemoState) {
  if (Object.keys(s.trips).length) return;
  const now = Date.now();
  for (let i = 0; i < 26; i++) {
    const [from, flat, flon, to, tlat, tlon] = HISTORY[i % HISTORY.length];
    const type = TYPES[i % 4];
    const pickup = { lat: flat, lon: flon, label: from }, dropoff = { lat: tlat, lon: tlon, label: to };
    ensureFleet(s, pickup, [type], 3);
    const driver = Object.values(s.drivers).find((d) => d.bot && d.vehicleType === type && haversineKm(d, pickup) < 3)!;
    const km = Math.round(haversineKm(pickup, dropoff) * 1.3 * 100) / 100;
    const minutes = Math.ceil(km / 20 * 60);
    const surge = i % 7 === 0 ? 1.3 : 1;
    const at = new Date(now - (i / 26) * 7 * 86_400_000 - 3_600_000).toISOString();
    const cancelled = i % 9 === 4;
    const t: DemoTrip = {
      id: crypto.randomUUID(), riderId: `sim-rider-${i}`, vehicleType: type, pickup, dropoff,
      status: cancelled ? 'CANCELLED' : 'COMPLETED',
      fare: { totalFare: fare(type, km, minutes, surge).totalFare, currency: 'INR', surgeMultiplier: surge, distanceKm: km, durationMinutes: minutes, estimated: false },
      paymentMethod: i % 3 ? 'UPI' : 'CASH', otp: '0000', driverId: driver.id, pickupEtaMinutes: 3 + (i % 5),
      failureReason: cancelled ? 'RIDER_CANCELLED' : null, rating: cancelled ? null : 4 + (i % 2), offer: null,
      createdAt: at, updatedAt: at, version: 3, declined: [],
    };
    s.trips[t.id] = t;
  }
}
