#!/usr/bin/env node
// Fleet simulator: stands in for driver phones so the platform has live supply anywhere in India.
//
// - A small fleet drives around each of several major cities (SIM_CITIES), with local number plates.
// - Book a ride anywhere else (Shimla, Madurai, a village in Bihar) and the traveller app asks the simulator
//   (POST /spawn on SIM_PORT) to bring a few drivers near that pickup; they then stay and cruise there.
// - Every tick each driver sends a GPS ping through the public API, exactly as the Partner app does.
//   Everyone drives along real roads: each ride leg and each idle cruise is a road route from /api/v1/routes.
// - Drivers offered a ride accept after a moment (or decline about 1 in 10, DECLINE_RATE), drive to the pickup,
//   take the OTP from the rider, drive to the drop and end the ride, all through the public APIs.
// Time is compressed (SPEED_KMH, 300 by default) so a ride takes a minute or two to watch.
//
//   JWT_SECRET=... node sim/fleet.mjs   (TRIP_URL / LOCATION_URL / PRICING_URL override the service addresses)
//
// The services require a login token. The simulator signs its own short-lived SIMULATOR token with the platform's
// JWT_SECRET (the same one the services use): it may drive only its own sim-* drivers.
//   SIM_CITIES="Pune,Kochi" FLEET="AUTO=4,BIKE=3,CAB=2,SEDAN=1" node sim/fleet.mjs

import http from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';

const TRIP = process.env.TRIP_URL ?? 'http://localhost:8080';
const LOCATION = process.env.LOCATION_URL ?? 'http://localhost:8081';
const PRICING = process.env.PRICING_URL ?? 'http://localhost:8082';
const SIM_PORT = Number(process.env.SIM_PORT ?? 8090);
const TICK_MS = Number(process.env.TICK_MS ?? 1000);
const SIM_CITIES = (process.env.SIM_CITIES ?? 'Bengaluru,Mumbai,Delhi,Hyderabad,Chennai,Kolkata,Pune,Ahmedabad,Jaipur,Lucknow')
  .split(',').map((s) => s.trim()).filter(Boolean);
const FLEET = Object.fromEntries((process.env.FLEET ?? 'AUTO=3,BIKE=2,CAB=2,SEDAN=1')
  .split(',').map((kv) => kv.split('=')).map(([k, v]) => [k.trim(), Number(v)]));
const SPAWN_FLEET = { AUTO: 2, BIKE: 2, CAB: 1, SEDAN: 1 };
const MAX_SPAWNED = Number(process.env.MAX_SPAWNED ?? 120);

// Compressed time: by default about 8x real city speed.
const SPEED_KM_PER_TICK = (Number(process.env.SPEED_KMH ?? 300) / 3600) * (TICK_MS / 1000);
const WANDER_KM_PER_TICK = SPEED_KM_PER_TICK / 6;
const WANDER_RADIUS_KM = 6;
const MAX_ROUTE_REQUESTS = 3;   // in flight at once
const IDLE_ROUTE_GAP_MS = 1000; // idle cruising asks for at most one new route a second: polite to public routers
const BOARDING_TICKS = 3;
const ALIGHT_TICKS = 2;
const DECLINE_RATE = Number(process.env.DECLINE_RATE ?? 0.1);

// Used if pricing-service's city list can't be fetched.
const FALLBACK_CITIES = [
  { name: 'Bengaluru', state: 'Karnataka', lat: 12.9716, lon: 77.5946 },
  { name: 'Mumbai', state: 'Maharashtra', lat: 19.0760, lon: 72.8777 },
  { name: 'Delhi', state: 'Delhi', lat: 28.6139, lon: 77.2090 },
  { name: 'Hyderabad', state: 'Telangana', lat: 17.3850, lon: 78.4867 },
  { name: 'Chennai', state: 'Tamil Nadu', lat: 13.0827, lon: 80.2707 },
  { name: 'Kolkata', state: 'West Bengal', lat: 22.5726, lon: 88.3639 },
  { name: 'Pune', state: 'Maharashtra', lat: 18.5204, lon: 73.8567 },
  { name: 'Ahmedabad', state: 'Gujarat', lat: 23.0225, lon: 72.5714 },
  { name: 'Jaipur', state: 'Rajasthan', lat: 26.9124, lon: 75.7873 },
  { name: 'Lucknow', state: 'Uttar Pradesh', lat: 26.8467, lon: 80.9462 },
];

// Vehicle registration prefix by state / UT.
const RTO_STATE = {
  'Andhra Pradesh': 'AP', 'Arunachal Pradesh': 'AR', Assam: 'AS', Bihar: 'BR', Chandigarh: 'CH', Chhattisgarh: 'CG',
  Delhi: 'DL', Goa: 'GA', Gujarat: 'GJ', Haryana: 'HR', 'Himachal Pradesh': 'HP', 'Jammu and Kashmir': 'JK',
  Jharkhand: 'JH', Karnataka: 'KA', Kerala: 'KL', Ladakh: 'LA', 'Madhya Pradesh': 'MP', Maharashtra: 'MH',
  Manipur: 'MN', Meghalaya: 'ML', Mizoram: 'MZ', Nagaland: 'NL', Odisha: 'OD', Puducherry: 'PY', Punjab: 'PB',
  Rajasthan: 'RJ', Sikkim: 'SK', 'Tamil Nadu': 'TN', Telangana: 'TS', Tripura: 'TR', 'Uttar Pradesh': 'UP',
  Uttarakhand: 'UK', 'West Bengal': 'WB', 'Andaman and Nicobar Islands': 'AN',
};

const FIRST = ['Ramesh', 'Suresh', 'Manjunath', 'Venkatesh', 'Raju', 'Mahesh', 'Prakash', 'Imran', 'Salim', 'Anil',
  'Ravi', 'Kiran', 'Arjun', 'Naveen', 'Santosh', 'Harish', 'Mohammed', 'Deepak', 'Amit', 'Sandeep', 'Rahul', 'Vijay',
  'Sunil', 'Rajesh', 'Abdul', 'Gurpreet', 'Subhash', 'Debasish', 'Karthik', 'Murugan', 'Anand', 'Joseph', 'Manoj',
  'Pradeep', 'Rakesh', 'Sanjay', 'Vinod', 'Biju', 'Tenzing', 'Bikash'];
const LAST = ['Kumar', 'Singh', 'Sharma', 'Yadav', 'Patil', 'Reddy', 'Das', 'Khan', 'Gowda', 'Nair', 'Pillai',
  'Shaikh', 'Jadhav', 'Mishra', 'Gupta', 'Ghosh', 'Rao', 'Naidu', 'Patel', 'Chauhan', 'Verma', 'Bora', 'Sahu'];
const LETTERS = 'ABCDEFGHJKMNPRSTUVWXYZ';

// Deterministic per-driver randomness so a restart keeps the same names and plates.
function seeded(seed) {
  let x = 0;
  for (const c of seed) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const slug = (s) => s.toLowerCase().replace(/\([^)]*\)/g, '').trim().replace(/[^a-z0-9]+/g, '-');

function makeDriver(id, type, home, state, startKm) {
  const r = seeded(id);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const start = offset(home, startKm[0] + r() * (startKm[1] - startKm[0]), r() * 360);
  return {
    id, type, home, ...start, heading: r() * 360,
    name: `${pick(FIRST)} ${pick(LAST)}`,
    vehicleNumber: `${RTO_STATE[state] ?? 'KA'} ${String(1 + Math.floor(r() * 60)).padStart(2, '0')} ${pick(LETTERS)}${pick(LETTERS)} ${String(1000 + Math.floor(r() * 9000))}`,
    rating: Math.round((4.3 + r() * 0.7) * 10) / 10,
    waited: 0,
  };
}

let cities = FALLBACK_CITIES;
const drivers = [];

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
const nearestCity = (p) => cities.reduce((best, c) => (haversineKm(p, c) < haversineKm(p, best) ? c : best), cities[0]);

// ---- roads
let routing = 0;
let lastIdleRoute = 0;

/**
 * Makes sure the driver has a road path for `key` (a ride leg, or an idle cruise) towards `target`.
 * Returns true once ready; until then the driver waits. If routing fails the path is a straight line.
 */
function ensurePath(d, key, target, idle = false) {
  if (d.pathKey === key) return true;
  if (d.routing === key || routing >= MAX_ROUTE_REQUESTS) return false;
  if (idle && Date.now() - lastIdleRoute < IDLE_ROUTE_GAP_MS) return false;
  if (idle) lastIdleRoute = Date.now();
  d.routing = key;
  routing++;
  const from = { lat: d.lat, lon: d.lon };
  const set = (points) => {
    if (d.routing !== key) return;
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
    // Somewhere nearby, drifting back towards home (its city, or where it was brought) when far out.
    d.heading += (Math.random() - 0.5) * 120;
    if (haversineKm(d, d.home) > WANDER_RADIUS_KM) {
      d.heading = (Math.atan2(d.home.lon - d.lon, d.home.lat - d.lat) * 180) / Math.PI;
    }
    d.cruiseTo = { ...offset(d, 0.8 + Math.random() * 1.5, d.heading), n: (d.cruiseTo?.n ?? 0) + 1 };
  }
  ensurePath(d, `idle-${d.cruiseTo.n}`, d.cruiseTo, true);
}

// ---- http
const JWT_SECRET = process.env.JWT_SECRET ?? '';
if (Buffer.byteLength(JWT_SECRET) < 32) {
  console.error('JWT_SECRET must be set (at least 32 characters, the same value the services use).');
  process.exit(1);
}
const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
let token = null;

/** An HS256 SIMULATOR token, renewed a few minutes before it expires. */
function bearer() {
  const now = Math.floor(Date.now() / 1000);
  if (!token || token.exp - now < 300) {
    const exp = now + 3600;
    const head = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({
      iss: process.env.JWT_ISSUER ?? 'safar', sub: 'simulator', roles: ['SIMULATOR'], jti: randomUUID(), iat: now, exp,
    })}`;
    token = { value: `Bearer ${head}.${createHmac('sha256', JWT_SECRET).update(head).digest('base64url')}`, exp };
  }
  return token.value;
}

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: bearer(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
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
const offDuty = (d) => call('PUT', `${LOCATION}/api/v1/drivers/${d.id}/status`, { status: 'OFFLINE' }).catch(() => {});

// ---- drivers brought to a new pickup
let spawnSeq = 0;
let spawnedTotal = 0;

/** Brings a few drivers of each type near `p` unless the simulator already has drivers close by. */
async function spawnNear(p) {
  const near = drivers.filter((d) => haversineKm(d, p) < 4);
  if (near.length >= 3) return { spawned: 0, nearby: near.length };
  // Keep the simulated fleet bounded: retire the oldest brought-in group that is not on a ride.
  const spawned = drivers.filter((d) => d.spawned);
  if (spawned.length >= MAX_SPAWNED) {
    const oldest = spawned.filter((d) => !d.busy).slice(0, 6);
    for (const d of oldest) { drivers.splice(drivers.indexOf(d), 1); void offDuty(d); }
  }
  const city = nearestCity(p);
  const area = `${slug(city.name)}-${Date.now().toString(36)}${(spawnSeq++).toString(36)}`;
  const home = { lat: p.lat, lon: p.lon };
  const fresh = Object.entries(SPAWN_FLEET).flatMap(([type, count]) => Array.from({ length: count }, (_, i) =>
    ({ ...makeDriver(`sim-${area}-${type.toLowerCase()}-${i + 1}`, type, home, city.state, [0.3, 2]), spawned: true })));
  drivers.push(...fresh);
  spawnedTotal += fresh.length;
  await Promise.allSettled(fresh.map(ping));
  console.log(`brought ${fresh.length} drivers near ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)} (${haversineKm(p, city).toFixed(0)} km from ${city.name})`);
  return { spawned: fresh.length, nearby: near.length };
}

function serve() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://sim');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/spawn' && (req.method === 'POST' || req.method === 'GET')) {
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 6 || lat > 37.5 || lon < 68 || lon > 97.5) {
        return send(400, { detail: 'lat/lon inside India required' });
      }
      return send(200, await spawnNear({ lat, lon }));
    }
    if (url.pathname === '/health') return send(200, { drivers: drivers.length });
    send(404, { detail: 'not found' });
  });
  server.on('error', (e) => console.log(`demo endpoint not started (${e.code}); drivers won't be brought to new pickups`));
  server.listen(SIM_PORT);
}

// ---- simulation
let tick = 0;
let rides = 0;
let declined = 0;
let lastError = '';

async function step() {
  tick++;
  const active = await call('GET', `${TRIP}/api/v1/trips?active=true&limit=500`);
  const byDriver = new Map(active.filter((t) => t.driverId).map((t) => [t.driverId, t]));
  const offers = new Map(active.filter((t) => t.status === 'REQUESTED' && t.offer).map((t) => [t.offer.driverId, t]));
  const work = [];

  for (const d of drivers) {
    const trip = byDriver.get(d.id);
    const offer = offers.get(d.id);
    d.busy = !!trip;
    if (!trip && offer) {
      // A ride request pops up on the driver's phone: they look at it for a moment, then answer.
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
        // A driver who dropped someone in another town now works there.
        d.home = { lat: trip.dropoff.lat, lon: trip.dropoff.lon };
        work.push(call('POST', `${TRIP}/api/v1/trips/${trip.id}/complete`));
      }
    }
    work.push(ping(d));
  }
  const failed = (await Promise.allSettled(work)).filter((r) => r.status === 'rejected');
  lastError = failed.length ? String(failed[0].reason?.message ?? failed[0].reason) : '';
  if (tick % Math.round(30_000 / TICK_MS) === 0 || failed.length) {
    console.log(`tick ${tick} · ${drivers.length} drivers · ${byDriver.size} on a ride · ${rides} rides completed · ${declined} offers declined`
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
  console.log('taking fleet off duty...');
  await Promise.allSettled(drivers.map(offDuty));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await waitForBackend();
cities = await call('GET', `${PRICING}/api/v1/places/cities`).catch(() => FALLBACK_CITIES);
for (const name of SIM_CITIES) {
  const city = cities.find((c) => c.name.toLowerCase().startsWith(name.toLowerCase()));
  if (!city) { console.log(`unknown city "${name}", skipped`); continue; }
  for (const [type, count] of Object.entries(FLEET)) {
    for (let i = 1; i <= count; i++) {
      drivers.push(makeDriver(`sim-${slug(city.name)}-${type.toLowerCase()}-${String(i).padStart(2, '0')}`, type,
        { lat: city.lat, lon: city.lon }, city.state, [0.3, 4]));
    }
  }
}
serve();
console.log(`${drivers.length} drivers on duty in ${SIM_CITIES.join(', ')} (${Object.entries(FLEET).map(([k, v]) => `${v} ${k}`).join(', ')} each);`
  + ` more are brought to any pickup in India that has none`);

// Simulated drivers from earlier runs that are not in this fleet go off duty, so riders aren't matched to ghosts.
const ours = new Set(drivers.map((d) => d.id));
const known = await call('GET', `${LOCATION}/api/v1/drivers`).catch(() => []);
await Promise.allSettled(known.filter((d) => d.driverId.startsWith('sim-') && !ours.has(d.driverId) && d.status === 'AVAILABLE')
  .map((d) => offDuty({ id: d.driverId })));
// Our drivers that went off duty when the simulator last stopped come back on duty.
await Promise.allSettled(drivers.map(async (d) => {
  await ping(d);
  const current = await call('GET', `${LOCATION}/api/v1/drivers/${d.id}`).catch(() => null);
  if (current?.status === 'OFFLINE') {
    await call('PUT', `${LOCATION}/api/v1/drivers/${d.id}/status`, { status: 'AVAILABLE' }).catch(() => {});
  }
}));
for (;;) {
  const started = Date.now();
  try { await step(); } catch (e) { console.log(`tick failed: ${e.message}`); }
  await new Promise((r) => setTimeout(r, Math.max(0, TICK_MS - (Date.now() - started))));
}
