// The demo's dispatcher and simulator, run by one tab at a time (a Web Lock picks it; another tab takes over when
// it closes). Every second it: offers waiting rides to the nearest free partner (real partners first, then the
// simulated fleet, 20 s to answer); drives simulated partners along the road to the pickup, starts the ride and
// drives to the drop; and sends real on-duty partners ride requests from simulated travellers.
import type { GeoPoint } from '../shared/api';
import { pointAlong } from '../shared/route';
import { ensureFleet, fare, seedHistory, surgeAt } from './fleet';
import * as geo from './geo';
import { isTerminal, touch, tx, type DemoDriver, type DemoState, type DemoTrip } from './store';

const OFFER_MS = 20_000;
const MATCH_GIVE_UP_MS = 60_000;
/** Simulated partners drive faster than life so a visitor sees the whole ride in a minute or two. */
const PICKUP_SECONDS = 35, RIDE_SECONDS = 60;
const WAIT_AT_PICKUP_MS = 5_000;
/** Simulated travellers' rides use this OTP, shown in the partner app's demo banner. */
export const DEMO_RIDER_OTP = '1234';

const fresh = (d: DemoDriver) => d.bot || Date.now() - d.lastSeen < 30_000;
const etaMinutes = (km: number) => Math.max(1, Math.ceil(km * 1.3 / 22 * 60));

/** The driver takes the ride: assigned, busy, and (if simulated) on the way to the pickup. */
export function assign(s: DemoState, t: DemoTrip, driverId: string) {
  const d = s.drivers[driverId];
  t.status = 'DRIVER_ASSIGNED';
  t.driverId = driverId;
  t.pickupEtaMinutes = t.offer?.etaMinutes ?? (d ? etaMinutes(geo.haversineKm(d, t.pickup)) : null);
  t.offer = null;
  t.botAcceptAt = undefined;
  touch(t);
  if (d) { d.status = 'BUSY'; d.currentTrip = t.id; d.plan = undefined; }
}

/** The ride is over (or cancelled): its driver is free again. */
export function freeDriver(s: DemoState, t: DemoTrip) {
  const d = t.driverId ? s.drivers[t.driverId] : undefined;
  if (d && d.currentTrip === t.id) { d.status = 'AVAILABLE'; d.currentTrip = null; d.plan = undefined; }
}

const planning = new Set<string>();
/** Fetch the road route for a simulated partner's next leg, then set them driving. */
function plan(driverId: string, tripId: string, leg: 'pickup' | 'drop', from: GeoPoint, to: GeoPoint) {
  const k = `${tripId}:${leg}`;
  if (planning.has(k)) return;
  planning.add(k);
  void geo.route(from, to).then((r) => tx((s) => {
    const d = s.drivers[driverId], t = s.trips[tripId];
    if (!d || !t || t.driverId !== driverId || isTerminal(t)) return;
    const path = r.points.length > 1 ? r.points : [[from.lat, from.lon], [to.lat, to.lon]] as [number, number][];
    // Join the exact pin at the end (the road may stop a few metres short).
    if (geo.haversineKm({ lat: path[path.length - 1][0], lon: path[path.length - 1][1] }, to) > 0.005) path.push([to.lat, to.lon]);
    let total = 0;
    for (let i = 1; i < path.length; i++) total += geo.haversineKm({ lat: path[i - 1][0], lon: path[i - 1][1] }, { lat: path[i][0], lon: path[i][1] }) * 1000;
    d.plan = { path, total, speed: Math.max(leg === 'pickup' ? 8 : 10, total / (leg === 'pickup' ? PICKUP_SECONDS : RIDE_SECONDS)),
               startedAt: Date.now(), tripId, leg };
  })).finally(() => planning.delete(k));
}

const asking = new Set<string>();
/** A simulated traveller near a real partner books a ride, offered to that partner. */
function askFor(driver: DemoDriver) {
  if (asking.has(driver.id)) return;
  asking.add(driver.id);
  const start = { lat: driver.lat, lon: driver.lon };
  const rawPickup = geo.offset(start, 350 + Math.random() * 700, Math.random() * 360);
  const rawDrop = geo.offset(rawPickup, 2500 + Math.random() * 4500, Math.random() * 360);
  void (async () => {
    // Snap both ends onto roads (where the route starts and ends), then name them.
    const toPickup = await geo.route(start, rawPickup);
    const pickupPt = toPickup.source === 'road' ? toPickup.points[toPickup.points.length - 1] : [rawPickup.lat, rawPickup.lon];
    const pickup0 = { lat: pickupPt[0], lon: pickupPt[1] };
    const ride = await geo.route(pickup0, rawDrop);
    const dropPt = ride.source === 'road' ? ride.points[ride.points.length - 1] : [rawDrop.lat, rawDrop.lon];
    const drop0 = { lat: dropPt[0], lon: dropPt[1] };
    const [pp, dp] = await Promise.all([geo.reverse(pickup0), geo.reverse(drop0)]);
    tx((s) => {
      const d = s.drivers[driver.id];
      if (!d || d.status !== 'AVAILABLE' || Object.values(s.trips).some((t) => t.offer?.driverId === d.id)) return;
      const surge = surgeAt(s, pickup0, d.vehicleType);
      const f = fare(d.vehicleType, ride.distanceKm, ride.durationMinutes, surge);
      const now = new Date();
      const distKm = toPickup.source === 'road' ? toPickup.distanceKm : geo.haversineKm(d, pickup0);
      const t: DemoTrip = {
        id: crypto.randomUUID(), riderId: `sim-rider-${Math.random().toString(36).slice(2, 8)}`, vehicleType: d.vehicleType,
        pickup: { ...pickup0, label: pp.name, address: pp.address, city: pp.city },
        dropoff: { ...drop0, label: dp.name, address: dp.address, city: dp.city },
        status: 'REQUESTED',
        fare: { totalFare: f.totalFare, currency: 'INR', surgeMultiplier: surge, distanceKm: ride.distanceKm,
                durationMinutes: ride.durationMinutes, estimated: ride.source !== 'road' },
        paymentMethod: Math.random() < 0.5 ? 'CASH' : 'UPI', otp: DEMO_RIDER_OTP, driverId: null, pickupEtaMinutes: null,
        failureReason: null, rating: null,
        offer: { driverId: d.id, distanceKm: Math.round(distKm * 100) / 100, etaMinutes: toPickup.source === 'road' ? toPickup.durationMinutes : etaMinutes(distKm),
                 expiresAt: new Date(now.getTime() + OFFER_MS).toISOString(), attempt: 1 },
        createdAt: now.toISOString(), updatedAt: now.toISOString(), version: 0, declined: [], forDriver: d.id,
      };
      s.trips[t.id] = t;
      s.riderAskedAt[d.id] = Date.now();
    });
  })().catch(() => undefined).finally(() => asking.delete(driver.id));
}

function tick() {
  const now = Date.now();
  const todo: (() => void)[] = [];
  tx((s) => {
    const trips = Object.values(s.trips);
    const offered = new Set(trips.filter((t) => t.offer).map((t) => t.offer!.driverId));
    // A real partner holding a simulated traveller's request: a real traveller's request takes its place.
    const simOffer = new Map(trips.filter((t) => t.forDriver && t.offer).map((t) => [t.offer!.driverId, t.id]));

    // Dispatch.
    for (const t of trips.filter((x) => x.status === 'REQUESTED')) {
      if (t.offer && Date.parse(t.offer.expiresAt) < now) {
        if (t.forDriver) { delete s.trips[t.id]; s.riderAskedAt[t.forDriver] = now; continue; } // no answer: they book elsewhere
        t.declined.push(t.offer.driverId);
        offered.delete(t.offer.driverId);
        t.offer = null;
        touch(t);
      }
      if (t.offer) {
        if (t.botAcceptAt && now >= t.botAcceptAt) assign(s, t, t.offer.driverId);
        continue;
      }
      if (t.forDriver) continue;
      if (now - Date.parse(t.createdAt) > MATCH_GIVE_UP_MS) {
        t.status = 'NO_DRIVER_FOUND'; t.failureReason = 'MATCH_TIMEOUT'; touch(t);
        continue;
      }
      const candidates = Object.values(s.drivers)
        .filter((d) => d.vehicleType === t.vehicleType && d.status === 'AVAILABLE' && fresh(d) && (!offered.has(d.id) || simOffer.has(d.id))
          && !t.declined.includes(d.id) && !s.suspended.includes(d.id))
        .map((d) => ({ d, km: geo.haversineKm(d, t.pickup) }))
        .filter((x) => x.km <= (x.d.bot ? 6 : 15)) // real partners from further away
        // Real partners first (someone trying both apps gets their own request), then the nearest.
        .sort((a, b) => Number(a.d.bot) - Number(b.d.bot) || a.km - b.km);
      const best = candidates[0];
      if (!best) { ensureFleet(s, t.pickup, [t.vehicleType]); continue; }
      if (simOffer.has(best.d.id)) { delete s.trips[simOffer.get(best.d.id)!]; simOffer.delete(best.d.id); }
      t.offer = { driverId: best.d.id, distanceKm: Math.round(best.km * 100) / 100, etaMinutes: etaMinutes(best.km),
                  expiresAt: new Date(now + OFFER_MS).toISOString(), attempt: t.declined.length + 1 };
      t.botAcceptAt = best.d.bot ? now + 1500 + Math.random() * 2000 : undefined;
      offered.add(best.d.id);
      touch(t);
    }

    // Simulated partners drive.
    for (const d of Object.values(s.drivers)) {
      if (!d.bot) {
        // A real partner who closed the app drops out of dispatch.
        if (d.status === 'AVAILABLE' && now - d.lastSeen > 120_000) d.status = 'OFFLINE';
        if (d.status === 'AVAILABLE' && now - d.lastSeen < 20_000 && !s.suspended.includes(d.id) && !offered.has(d.id)
            && now - (s.riderAskedAt[d.id] ?? 0) > 12_000) {
          const dd = { ...d };
          todo.push(() => askFor(dd));
        }
        continue;
      }
      const t = d.currentTrip ? s.trips[d.currentTrip] : undefined;
      if (!t || isTerminal(t)) { if (d.status === 'BUSY') { d.status = 'AVAILABLE'; d.currentTrip = null; d.plan = undefined; } continue; }
      if (d.plan) {
        const { point, done } = pointAlong(d.plan.path, (now - d.plan.startedAt) / 1000 * d.plan.speed);
        d.lat = point[0]; d.lon = point[1];
        if (!done) continue;
        const leg = d.plan.leg;
        d.plan = undefined;
        if (leg === 'pickup') { t.arrivedAt = now; touch(t); }
        else { t.status = 'COMPLETED'; touch(t); freeDriver(s, t); }
        continue;
      }
      if (t.status === 'DRIVER_ASSIGNED' && !t.arrivedAt) {
        const from = { lat: d.lat, lon: d.lon }, to = t.pickup, id = d.id;
        todo.push(() => plan(id, t.id, 'pickup', from, to));
      } else if (t.status === 'DRIVER_ASSIGNED' && t.arrivedAt && now - t.arrivedAt > WAIT_AT_PICKUP_MS) {
        t.status = 'IN_PROGRESS'; // the simulated driver heard the OTP
        touch(t);
      } else if (t.status === 'IN_PROGRESS') {
        const from = { lat: d.lat, lon: d.lon }, to = t.dropoff, id = d.id;
        todo.push(() => plan(id, t.id, 'drop', from, to));
      }
    }
  });
  todo.forEach((f) => f());
}

let started = false;
/** Start the simulator in this tab, or queue to take over when the tab running it closes. */
export function startSim() {
  if (started) return;
  started = true;
  tx(seedHistory);
  const run = () => new Promise<void>(() => { tick(); setInterval(tick, 1000); });
  if ('locks' in navigator) void navigator.locks.request('safar-demo-sim', run);
  else void run();
}
