#!/usr/bin/env node
// Fleet simulator: stands in for the driver phones so the platform has live supply.
// Every tick it sends each simulated driver's GPS ping (exactly what the Partner app does). Drivers offered a
// ride accept it after a moment (or decline about 1 in 10, set DECLINE_RATE). Drivers who get a ride drive to the pickup, take the OTP from the rider, drive to the drop and end the ride, all
// through the same public APIs a real driver uses. Vehicles follow real roads: each leg (and each idle
// cruise) is a road route from the platform's routing endpoint, so they move along streets, not through
// buildings. Time is compressed: a ride takes a minute or two (SPEED_KMH sets the simulated speed).
//
//   node sim/fleet.mjs                    (TRIP_URL / LOCATION_URL / PRICING_URL override the service addresses)
//   FLEET="AUTO=8,BIKE=5,CAB=5,SEDAN=3" node sim/fleet.mjs

const TRIP = process.env.TRIP_URL ?? 'http://localhost:8080';
const LOCATION = process.env.LOCATION_URL ?? 'http://localhost:8081';
const PRICING = process.env.PRICING_URL ?? 'http://localhost:8082';
const TICK_MS = Number(process.env.TICK_MS ?? 1000);
const FLEET = Object.fromEntries((process.env.FLEET ?? 'AUTO=8,BIKE=5,CAB=5,SEDAN=3')
  .split(',').map((kv) => kv.split('=')).map(([k, v]) => [k.trim(), Number(v)]));

const CENTER = { lat: 12.9716, lon: 77.5946 }; // Bengaluru
// Compressed time: by default about 8x real city speed, so a 5 km ride takes ~1 minute to watch.
const SPEED_KM_PER_TICK = (Number(process.env.SPEED_KMH ?? 300) / 3600) * (TICK_MS / 1000);
const WANDER_KM_PER_TICK = SPEED_KM_PER_TICK / 4;
const MAX_ROUTE_REQUESTS = 3; // in flight at once: polite to the routing engine, routes are cached anyway
const WANDER_RADIUS_KM = 5;
const BOARDING_TICKS = 3; // rider walks up and reads out the OTP
const ALIGHT_TICKS = 2;   // rider pays and gets out
const DECLINE_RATE = Number(process.env.DECLINE_RATE ?? 0.1); // share of ride offers a driver turns down

const FIRST = ['Ramesh', 'Suresh', 'Manjunath', 'Venkatesh', 'Raju', 'Mahesh', 'Prakash', 'Nagaraj', 'Shivakumar',
  'Imran', 'Salim', 'Anil', 'Ravi', 'Kiran', 'Basavaraj', 'Lokesh', 'Arjun', 'Naveen', 'Santosh', 'Harish',
  'Mohammed', 'Sathish', 'Girish', 'Deepak'];
const LAST = ['Kumar', 'Gowda', 'Reddy', 'Naik', 'Shetty', 'Rao', 'Pasha', 'Khan', 'Murthy', 'Hegde', 'S', 'M'];
const RTO = ['01', '02', '03', '04', '05', '41', '50', '51', '53'];
const LETTERS = 'ABCDEFGHJKMNPRSTUVWXYZ';

// Deterministic per-driver randomness so a restart keeps the same names and plates.
function seeded(seed) {
  let x = 0;
  for (const c of seed) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function makeDriver(type, n) {
  const id = `sim-${type.toLowerCase()}-${String(n).padStart(2, '0')}`;
  const r = seeded(id);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const start = offset(CENTER, 0.3 + r() * 4, r() * 360);
  return {
    id, type, ...start, heading: r() * 360,
    name: `${pick(FIRST)} ${pick(LAST)}`,
    vehicleNumber: `KA ${pick(RTO)} ${pick(LETTERS)}${pick(LETTERS)} ${String(1000 + Math.floor(r() * 9000))}`,
    rating: Math.round((4.3 + r() * 0.7) * 10) / 10,
    waited: 0,
  };
}

const drivers = Object.entries(FLEET).flatMap(([type, count]) =>
  Array.from({ length: count }, (_, i) => makeDriver(type, i + 1)));

// ---- geo
function haversineKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}
function offset(p, km, bearingDeg) {
  const b = (bearingDeg * Math.PI) / 180;
  return {
    lat: p.lat + (km * Math.cos(b)) / 110.574,
    lon: p.lon + (km * Math.sin(b)) / (111.32 * Math.cos((p.lat * Math.PI) / 180)),
  };
}
function stepTowards(from, to, km) {
  const d = haversineKm(from, to);
  if (d <= km) return { lat: to.lat, lon: to.lon };
  const f = km / d;
  return { lat: from.lat + (to.lat - from.lat) * f, lon: from.lon + (to.lon - from.lon) * f };
}

// ---- roads
let routing = 0;

/**
 * Makes sure the driver has a road path for `key` (a trip leg, or an idle cruise) towards `target`.
 * Returns true once the path is ready; until then the driver waits a tick. If routing fails the path is
 * a straight line, so the simulation never stalls.
 */
function ensurePath(d, key, target) {
  if (d.pathKey === key) return true;
  if (d.routing === key || routing >= MAX_ROUTE_REQUESTS) return false;
  d.routing = key;
  routing++;
  const from = { lat: d.lat, lon: d.lon };
  const set = (points) => {
    if (d.routing !== key) return;
    // Start from where the vehicle is and end exactly at the target, not at the snapped road points.
    d.path = [from, ...points, { lat: target.lat, lon: target.lon }];
    d.pathKey = key;
    d.leg = 0;
    d.routing = null;
  };
  call('GET', `${PRICING}/api/v1/routes?fromLat=${from.lat}&fromLon=${from.lon}&toLat=${target.lat}&toLon=${target.lon}`)
    .then((r) => set(r.points.map(([lat, lon]) => ({ lat, lon }))))
    .catch(() => set([]))
    .finally(() => { routing--; });
  return false;
}

/** Moves the driver `km` along its path. Returns true at the end of the path. */
function drive(d, km) {
  let left = km;
  while (d.path && d.leg < d.path.length) {
    const next = d.path[d.leg];
    const gap = haversineKm(d, next);
    if (gap > left) {
      Object.assign(d, stepTowards(d, next, left));
      return false;
    }
    Object.assign(d, { lat: next.lat, lon: next.lon });
    left -= gap;
    d.leg++;
  }
  return true;
}

function cruise(d) {
  if (d.pathKey?.startsWith('idle') && !drive(d, WANDER_KM_PER_TICK)) return;
  if (d.pathKey?.startsWith('idle') || !d.cruiseTo) {
    // Pick somewhere nearby to drive to, drifting back towards the centre when far out.
    d.heading += (Math.random() - 0.5) * 120;
    if (haversineKm(d, CENTER) > WANDER_RADIUS_KM) {
      d.heading = (Math.atan2(CENTER.lon - d.lon, CENTER.lat - d.lat) * 180) / Math.PI;
    }
    d.cruiseTo = { ...offset(d, 0.8 + Math.random() * 1.5, d.heading), n: (d.cruiseTo?.n ?? 0) + 1 };
  }
  ensurePath(d, `idle-${d.cruiseTo.n}`, d.cruiseTo);
}

// ---- http
async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : undefined;
}
const ping = (d) => call('PUT', `${LOCATION}/api/v1/drivers/${d.id}/location`, {
  latitude: d.lat, longitude: d.lon, vehicleType: d.type, rating: d.rating, name: d.name, vehicleNumber: d.vehicleNumber,
});

// ---- simulation
let tick = 0;
let rides = 0;
let declined = 0;
let lastError = '';

async function step() {
  tick++;
  const active = await call('GET', `${TRIP}/api/v1/trips?active=true&limit=200`);
  const byDriver = new Map(active.filter((t) => t.driverId).map((t) => [t.driverId, t]));
  const offers = new Map(active.filter((t) => t.status === 'REQUESTED' && t.offer).map((t) => [t.offer.driverId, t]));
  const work = [];

  for (const d of drivers) {
    const trip = byDriver.get(d.id);
    const offer = offers.get(d.id);
    if (!trip && offer) {
      // A ride request pops up on the driver's phone: they look at it for a couple of seconds, then answer.
      if (d.considering !== offer.id) {
        d.considering = offer.id;
      } else {
        d.considering = null;
        const answer = Math.random() < DECLINE_RATE ? 'decline' : 'accept';
        if (answer === 'decline') declined++;
        work.push(call('POST', `${TRIP}/api/v1/trips/${offer.id}/${answer}`, { driverId: d.id }));
      }
    } else if (!trip) {
      d.waited = 0;
      cruise(d);
    } else if (trip.status === 'DRIVER_ASSIGNED') {
      d.cruiseTo = null;
      if (ensurePath(d, `${trip.id}-pickup`, trip.pickup)) drive(d, SPEED_KM_PER_TICK);
      if (haversineKm(d, trip.pickup) < 0.01 && ++d.waited > BOARDING_TICKS) {
        d.waited = 0;
        // The rider reads the OTP out from their app (here: fetched from the rider-facing endpoint).
        work.push(call('GET', `${TRIP}/api/v1/trips/${trip.id}`)
          .then((t) => call('POST', `${TRIP}/api/v1/trips/${trip.id}/start`, { otp: t.otp })));
      }
    } else if (trip.status === 'IN_PROGRESS') {
      if (ensurePath(d, `${trip.id}-drop`, trip.dropoff)) drive(d, SPEED_KM_PER_TICK);
      if (haversineKm(d, trip.dropoff) < 0.01 && ++d.waited > ALIGHT_TICKS) {
        d.waited = 0;
        rides++;
        work.push(call('POST', `${TRIP}/api/v1/trips/${trip.id}/complete`));
      }
    }
    work.push(ping(d));
  }
  const failed = (await Promise.allSettled(work)).filter((r) => r.status === 'rejected');
  lastError = failed.length ? String(failed[0].reason?.message ?? failed[0].reason) : '';
  if (tick % Math.round(30_000 / TICK_MS) === 0 || failed.length) {
    const busy = byDriver.size;
    console.log(`tick ${tick} · ${drivers.length} drivers · ${busy} on a ride · ${rides} rides completed · ${declined} offers declined`
      + (lastError ? ` · error: ${lastError}` : ''));
  }
}

async function waitForBackend() {
  for (let i = 0; ; i++) {
    try {
      await call('GET', `${TRIP}/api/v1/trips?limit=1`);
      await call('GET', `${LOCATION}/api/v1/drivers`);
      return;
    } catch {
      if (i % 5 === 0) console.log(`waiting for trip-service (${TRIP}) and location-service (${LOCATION})...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

let stopping = false;
async function shutdown() {
  if (stopping) process.exit(1);
  stopping = true;
  console.log('[sim] taking fleet off duty...');
  await Promise.allSettled(drivers.map((d) => call('PUT', `${LOCATION}/api/v1/drivers/${d.id}/status`, { status: 'OFFLINE' })));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await waitForBackend();
console.log(`${drivers.length} drivers on duty around Bengaluru (${Object.entries(FLEET).map(([k, v]) => `${v} ${k}`).join(', ')})`);
// Drivers that went off duty when the simulator last stopped come back on duty.
await Promise.allSettled(drivers.map(async (d) => {
  await ping(d);
  const current = await call('GET', `${LOCATION}/api/v1/drivers/${d.id}`).catch(() => null);
  // Only OFFLINE drivers are brought back: one still BUSY on a ride must not be offered new rides.
  if (current?.status === 'OFFLINE') {
    await call('PUT', `${LOCATION}/api/v1/drivers/${d.id}/status`, { status: 'AVAILABLE' }).catch(() => {});
  }
}));
for (;;) {
  const started = Date.now();
  try { await step(); } catch (e) { console.log(`tick failed: ${e.message}`); }
  await new Promise((r) => setTimeout(r, Math.max(0, TICK_MS - (Date.now() - started))));
}
