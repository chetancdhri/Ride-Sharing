// State of the browser-only demo, kept in localStorage so the traveller, partner and admin apps open in
// different tabs of one browser see the same rides, drivers and audit log (like the real services sharing Redis).
import type { AuditEntry, DriverStatus, Trip, VehicleType } from '../shared/api';

export interface DemoTrip extends Trip {
  /** Ids of drivers who declined or let the offer lapse. */
  declined: string[];
  /** A simulated traveller's request, offered to one real (human) partner only. */
  forDriver?: string;
  /** When the simulated driver offered this ride accepts it (ms). */
  botAcceptAt?: number;
  /** When the driver reached the pickup (ms). */
  arrivedAt?: number;
}

export interface DriverPlan { path: [number, number][]; total: number; speed: number; startedAt: number; tripId: string; leg: 'pickup' | 'drop' }

export interface DemoDriver {
  id: string; vehicleType: VehicleType; status: DriverStatus; lat: number; lon: number; rating: number;
  lastSeen: number; currentTrip: string | null; name: string | null; vehicleNumber: string | null;
  /** A simulated partner (drives itself); real partners are people using the partner app. */
  bot: boolean;
  plan?: DriverPlan;
}

export interface DemoState {
  v: 1;
  trips: Record<string, DemoTrip>;
  drivers: Record<string, DemoDriver>;
  suspended: string[];
  audit: AuditEntry[];
  otps: Record<string, { code: string; at: number }>;
  deleted: string[];
  /** Last time a simulated traveller asked each real partner for a ride (ms). */
  riderAskedAt: Record<string, number>;
}

const KEY = 'safar.demo.v1';
const fresh = (): DemoState => ({ v: 1, trips: {}, drivers: {}, suspended: [], audit: [], otps: {}, deleted: [], riderAskedAt: {} });

export function load(): DemoState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as DemoState | null;
    return s?.v === 1 ? s : fresh();
  } catch {
    return fresh();
  }
}

function save(s: DemoState) {
  // Keep it small: the newest 150 rides, no stale login codes.
  const trips = Object.values(s.trips);
  if (trips.length > 150) {
    trips.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(150).forEach((t) => delete s.trips[t.id]);
  }
  for (const [k, o] of Object.entries(s.otps)) if (Date.now() - o.at > 10 * 60_000) delete s.otps[k];
  if (s.audit.length > 300) s.audit.length = 300;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    localStorage.removeItem(KEY); // storage full: start over rather than break
  }
}

/** Read, change and write the state in one go. */
export function tx<T>(fn: (s: DemoState) => T): T {
  const s = load();
  const out = fn(s);
  save(s);
  return out;
}

export const isTerminal = (t: Trip) => t.status === 'COMPLETED' || t.status === 'CANCELLED' || t.status === 'NO_DRIVER_FOUND';

export function audit(s: DemoState, actor: string, action: string, target: string | null = null, detail: string | null = null) {
  s.audit.unshift({ at: new Date().toISOString(), actor, action, target, detail, ip: 'demo' });
}

export function touch(t: Trip) {
  t.updatedAt = new Date().toISOString();
  t.version++;
}
