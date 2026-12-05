import { useSyncExternalStore } from 'react';
import { api, type GeoPoint, type Trip, type VehicleType } from '../api';
import { CITY_CENTER, haversineKm, offset, stepTowards } from '../geo';

/**
 * Browser-side fleet simulator: stands in for the driver apps so the platform has live supply.
 * Every tick it pings each simulated driver's location (exactly what a real driver app does), and
 * on autopilot it drives assigned drivers to the pickup, starts the trip, drives to the dropoff
 * and completes it, using the same public APIs a driver would.
 */
export interface SimDriver {
  id: string;
  type: VehicleType;
  lat: number;
  lon: number;
  rating: number;
  heading: number;
  /** Trip this driver is currently working, as last seen by the simulator. */
  tripId?: string;
  phase?: 'TO_PICKUP' | 'AT_PICKUP' | 'TO_DROPOFF' | 'AT_DROPOFF';
}

interface SimState {
  enabled: boolean;
  autopilot: boolean;
  drivers: SimDriver[];
  ticks: number;
  lastError?: string;
}

const STORAGE_KEY = 'rideshare.sim.v1';
const TICK_MS = 2000;
const TRIP_SPEED_KM_PER_TICK = 0.18; // time-compressed so a demo trip takes ~half a minute
const WANDER_KM_PER_TICK = 0.03;
const WANDER_RADIUS_KM = 4;

function load(): SimState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...JSON.parse(raw), ticks: 0, lastError: undefined };
  } catch {
    /* ignore corrupt state */
  }
  return { enabled: true, autopilot: true, drivers: [], ticks: 0 };
}

class FleetSimulator {
  private state: SimState = load();
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<SimState>) {
    this.state = { ...this.state, ...patch };
    const { enabled, autopilot, drivers } = this.state;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled, autopilot, drivers }));
    this.listeners.forEach((l) => l());
  }

  boot() {
    if (this.state.enabled && this.state.drivers.length === 0) this.spawn(10, 4);
    this.setEnabled(this.state.enabled);
  }

  isSim(driverId: string) {
    return this.state.drivers.some((d) => d.id === driverId);
  }

  setEnabled(enabled: boolean) {
    clearInterval(this.timer);
    this.timer = undefined;
    if (enabled) {
      this.timer = setInterval(() => void this.tick(), TICK_MS);
      void this.tick();
    }
    this.set({ enabled });
  }

  setAutopilot(autopilot: boolean) {
    this.set({ autopilot });
  }

  spawn(cars: number, bikes: number, around: GeoPoint = CITY_CENTER) {
    const existing = new Set(this.state.drivers.map((d) => d.id));
    const next = [...this.state.drivers];
    const add = (type: VehicleType, count: number) => {
      let n = 1;
      for (let i = 0; i < count; i++) {
        while (existing.has(`sim-${type.toLowerCase()}-${String(n).padStart(2, '0')}`)) n++;
        const id = `sim-${type.toLowerCase()}-${String(n).padStart(2, '0')}`;
        existing.add(id);
        const p = offset(around, 0.3 + Math.random() * 3.2, Math.random() * 360);
        next.push({
          id, type, lat: p.lat, lon: p.lon, heading: Math.random() * 360,
          rating: Math.round((4.2 + Math.random() * 0.8) * 10) / 10,
        });
      }
    };
    add('CAR', cars);
    add('BIKE', bikes);
    this.set({ drivers: next });
  }

  /** Takes all simulated drivers offline and forgets them. */
  async clear() {
    const ids = this.state.drivers.map((d) => d.id);
    this.set({ drivers: [] });
    await Promise.allSettled(ids.map((id) => api.setStatus(id, 'OFFLINE')));
  }

  private async tick() {
    if (this.busy || !this.state.enabled) return;
    this.busy = true;
    try {
      const active = await api.trips({ active: true, limit: 200 });
      const byDriver = new Map<string, Trip>();
      active.forEach((t) => t.driverId && byDriver.set(t.driverId, t));

      const actions: Promise<unknown>[] = [];
      const drivers = this.state.drivers.map((d) => {
        const trip = byDriver.get(d.id);
        const next = { ...d };
        if (!trip) {
          next.tripId = undefined;
          next.phase = undefined;
          this.wander(next);
        } else if (trip.status === 'DRIVER_ASSIGNED') {
          next.tripId = trip.id;
          const p = stepTowards(next, trip.pickup, TRIP_SPEED_KM_PER_TICK);
          Object.assign(next, p);
          const arrived = haversineKm(next, trip.pickup) < 0.01;
          // Wait one tick at the pickup so riders see "driver arrived" before the trip starts.
          if (arrived && next.phase === 'AT_PICKUP' && this.state.autopilot) {
            actions.push(api.tripAction(trip.id, 'start'));
          }
          next.phase = arrived ? 'AT_PICKUP' : 'TO_PICKUP';
        } else if (trip.status === 'IN_PROGRESS') {
          next.tripId = trip.id;
          Object.assign(next, stepTowards(next, trip.dropoff, TRIP_SPEED_KM_PER_TICK));
          const arrived = haversineKm(next, trip.dropoff) < 0.01;
          if (arrived && next.phase === 'AT_DROPOFF' && this.state.autopilot) {
            actions.push(api.tripAction(trip.id, 'complete'));
          }
          next.phase = arrived ? 'AT_DROPOFF' : 'TO_DROPOFF';
        }
        actions.push(api.ping(next.id, next, next.type, next.rating));
        return next;
      });
      // Drivers might have been cleared while we were awaiting.
      if (this.state.drivers.length > 0) this.set({ drivers });
      const results = await Promise.allSettled(actions);
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
      this.set({ ticks: this.state.ticks + 1, lastError: failed ? String(failed.reason?.message ?? failed.reason) : undefined });
    } catch (e) {
      this.set({ lastError: e instanceof Error ? e.message : String(e) });
    } finally {
      this.busy = false;
    }
  }

  /** Idle drivers cruise around, drifting back towards the city centre if they stray too far. */
  private wander(d: SimDriver) {
    d.heading += (Math.random() - 0.5) * 50;
    if (haversineKm(d, CITY_CENTER) > WANDER_RADIUS_KM) {
      const back = (Math.atan2(CITY_CENTER.lon - d.lon, CITY_CENTER.lat - d.lat) * 180) / Math.PI;
      d.heading = back + (Math.random() - 0.5) * 40;
    }
    Object.assign(d, offset(d, WANDER_KM_PER_TICK, d.heading));
  }
}

export const simulator = new FleetSimulator();

export function useSimulator() {
  return useSyncExternalStore(simulator.subscribe, simulator.getSnapshot);
}
