// The browser-only demo's backend: answers the same REST calls as trip-, location- and pricing-service, from
// state shared by this browser's tabs (store.ts), while sim.ts plays the simulated drivers and travellers.
// Loaded only in the demo build (VITE_DEMO=1); the real apps never include it.
import {
  ApiError, type DriverView, type GeoPoint, type Legal, type NearbyDriver, type PaymentMethod, type Quote, type Trip,
  type VehicleType,
} from '../shared/api';
import { MAX_TRIP_KM } from '../shared/geo';
import { ensureFleet, fare, geohash, surgeAt, TYPES, zones } from './fleet';
import * as geo from './geo';
import { startSim, assign, freeDriver } from './sim';
import { audit, isTerminal, load, touch, tx, type DemoDriver, type DemoState, type DemoTrip } from './store';

export const DEMO_ADMIN_PASSWORD = 'demo';

interface Caller { sub: string; roles: string[] }
const isAdmin = (c: Caller | null) => !!c?.roles.includes('ADMIN');

function caller(token: string | undefined): Caller | null {
  if (!token?.startsWith('demo.')) return null;
  try { return JSON.parse(atob(token.slice(5))) as Caller; } catch { return null; }
}

const fail = (status: number, detail: string): never => { throw new ApiError(detail, status); };
const need = (ok: unknown, status = 403, detail = 'You are not allowed to do that.') => { if (!ok) fail(status, detail); };

function issue(sub: string, roles: string[]) {
  return { token: `demo.${btoa(JSON.stringify({ sub, roles }))}`, subject: sub, roles,
           expiresAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString() };
}

/** What a caller may see of a ride: only the traveller gets the OTP they read out to the driver. */
function view(t: DemoTrip, c: Caller | null): Trip {
  const { declined: _d, forDriver: _f, botAcceptAt: _b, arrivedAt: _a, ...trip } = t;
  return { ...trip, otp: c?.sub === t.riderId ? t.otp : null };
}

function driverView(d: DemoDriver, showPosition = true): DriverView {
  const stale = !d.bot && Date.now() - d.lastSeen > 60_000;
  return { driverId: d.id, vehicleType: d.vehicleType, status: d.status, latitude: showPosition ? d.lat : 0,
           longitude: showPosition ? d.lon : 0, rating: d.rating, lastSeen: new Date(d.bot ? Date.now() : d.lastSeen).toISOString(),
           currentTrip: d.currentTrip, stale, name: d.name, vehicleNumber: d.vehicleNumber };
}

const num = (q: URLSearchParams, k: string) => {
  const v = Number(q.get(k));
  if (q.get(k) == null || Number.isNaN(v)) fail(400, `${k} is required`);
  return v;
};

async function quote(type: VehicleType, p: GeoPoint, d: GeoPoint): Promise<Quote> {
  if (!TYPES.includes(type)) fail(400, 'Unknown vehicle type');
  const r = await geo.route(p, d);
  const surge = tx((s) => { ensureFleet(s, p); return surgeAt(s, p, type); });
  const f = fare(type, r.distanceKm, r.durationMinutes, surge);
  return { quoteId: crypto.randomUUID(), vehicleType: type, zone: `${type}:${geohash(p.lat, p.lon)}`, surgeMultiplier: surge,
           distanceKm: r.distanceKm, durationMinutes: r.durationMinutes, ...f, currency: 'INR',
           expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(), routeSource: r.source };
}

const LEGAL: Legal = {
  operator: 'Safar (portfolio demo)', address: null, supportEmail: null, grievanceName: null, grievanceEmail: null,
  grievancePhone: null, jurisdiction: 'India', retentionDays: 90, policyVersion: '2026-12-01',
};

const BREAKERS: Record<string, string[]> = {
  trip: ['pricing', 'location', 'matching'], location: ['redis'], pricing: ['routing', 'geocoding', 'google-routes', 'google-places'], matching: ['location'],
};

/** Answers one API call: the parsed JSON body, or an ApiError with the status the real service would give. */
export async function demoRequest(path: string, init: RequestInit | undefined, token: string | undefined): Promise<unknown> {
  startSim();
  const url = new URL(path, location.origin);
  const q = url.searchParams;
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const c = caller(token);
  const seg = url.pathname.replace(/^\/api\/v1\//, '').split('/').map(decodeURIComponent);
  await new Promise((r) => setTimeout(r, 40 + Math.random() * 80)); // a little network-like latency

  // ---- actuator (admin Services page) ----
  if (url.pathname.startsWith('/svc/')) {
    const [, , svc, , what] = url.pathname.split('/');
    if (what === 'health') return { status: 'UP' };
    return { circuitBreakers: Object.fromEntries((BREAKERS[svc] ?? []).map((n) => [n, {
      state: 'CLOSED', failureRate: '-1.0%', slowCallRate: '-1.0%', bufferedCalls: 0, failedCalls: 0, notPermittedCalls: 0 }])) };
  }

  switch (seg[0]) {
    case 'auth': return authApi(seg[1], body);
    case 'legal': return LEGAL;
    case 'places': return placesApi(seg[1], q);
    case 'routes': return geo.route({ lat: num(q, 'fromLat'), lon: num(q, 'fromLon') }, { lat: num(q, 'toLat'), lon: num(q, 'toLon') },
      q.get('heading') == null ? null : Number(q.get('heading')));
    case 'pricing':
      if (seg[1] === 'zones') return zones(load());
      return quote(q.get('vehicleType') as VehicleType, { lat: num(q, 'pickupLat'), lon: num(q, 'pickupLon') },
        { lat: num(q, 'dropoffLat'), lon: num(q, 'dropoffLon') });
  }
  need(c, 401, 'Please sign in again.');
  const me = c!;
  switch (seg[0]) {
    case 'me': return meApi(method, me);
    case 'admin': need(isAdmin(me)); return load().audit.slice(0, Number(q.get('limit') ?? 300));
    case 'trips': return tripsApi(method, seg.slice(1), q, body, me);
    case 'drivers': return driversApi(method, seg.slice(1), q, body, me);
  }
  return fail(404, `No such endpoint: ${url.pathname}`);
}

function authApi(op: string, body: any) {
  if (op === 'logout') return undefined;
  if (op === 'admin') {
    return tx((s) => {
      if (body.password !== DEMO_ADMIN_PASSWORD) { audit(s, 'admin', 'admin.login-failed'); return fail(401, 'Wrong password.'); }
      audit(s, 'admin', 'admin.login');
      return issue('admin', ['ADMIN']);
    });
  }
  const phone = String(body.phone ?? '').replace(/\D/g, '').slice(-10);
  if (!/^[6-9]\d{9}$/.test(phone)) fail(400, 'Enter a valid 10-digit Indian mobile number.');
  const role = body.role === 'DRIVER' ? 'DRIVER' : 'RIDER';
  const key = `${role}:${phone}`;
  if (op === 'otp') {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    tx((s) => { s.otps[key] = { code, at: Date.now() }; });
    return { expiresInSeconds: 300, devOtp: code };
  }
  return tx((s) => {
    const o = s.otps[key];
    if (!o) return fail(401, 'The code has expired. Ask for a new one.');
    if (String(body.otp ?? '').trim() !== o.code) return fail(401, 'That code is not right. Check the SMS and try again.');
    if (!body.acceptTerms) return fail(400, 'Please accept the Terms of Service and Privacy Policy to continue.');
    delete s.otps[key];
    const sub = (role === 'RIDER' ? 'rider-' : 'partner-') + phone;
    s.deleted = s.deleted.filter((x) => x !== sub);
    return issue(sub, [role]);
  });
}

async function placesApi(op: string | undefined, q: URLSearchParams) {
  const near = q.get('lat') && q.get('lon') ? { lat: Number(q.get('lat')), lon: Number(q.get('lon')) } : null;
  switch (op) {
    case undefined: case '': return geo.search(q.get('q') ?? '', near, Number(q.get('limit') ?? 6));
    case 'nearby': return geo.nearby({ lat: num(q, 'lat'), lon: num(q, 'lon') }, Number(q.get('limit') ?? 12));
    case 'reverse': return geo.reverse({ lat: num(q, 'lat'), lon: num(q, 'lon') });
    case 'cities': return geo.cities();
    default: return fail(404, 'Place not found');
  }
}

function meApi(method: string, me: Caller) {
  return tx((s) => {
    const mine = Object.values(s.trips).filter((t) => t.riderId === me.sub || t.driverId === me.sub);
    if (method === 'DELETE') {
      for (const t of mine) {
        if (!isTerminal(t)) { t.status = 'CANCELLED'; t.failureReason = 'RIDER_CANCELLED'; touch(t); freeDriver(s, t); }
        if (t.riderId === me.sub) t.riderId = 'deleted-account';
      }
      delete s.drivers[me.sub];
      s.deleted.push(me.sub);
      audit(s, me.sub, 'account.delete', me.sub);
      return undefined;
    }
    return { account: { id: me.sub, roles: me.roles }, rides: mine.map((t) => view(t, me)),
             partnerProfile: s.drivers[me.sub] ? driverView(s.drivers[me.sub]) : null,
             note: 'Safar demo: this data lives only in this browser (localStorage).' };
  });
}

const getTrip = (s: DemoState, id: string) => s.trips[id] ?? fail(404, `No ride ${id}`);

async function tripsApi(method: string, seg: string[], q: URLSearchParams, body: any, me: Caller) {
  const [id, action] = seg;
  const asDriver = (driverId: string) => need(me.sub === driverId || isAdmin(me));

  if (!id && method === 'POST') {
    const riderId = me.roles.includes('RIDER') ? me.sub : body.riderId;
    need(riderId);
    const pickup = body.pickup as GeoPoint, dropoff = body.dropoff as GeoPoint;
    if (geo.haversineKm(pickup, dropoff) < 0.05) fail(400, 'Pickup and drop are the same place.');
    if (geo.haversineKm(pickup, dropoff) > MAX_TRIP_KM) fail(400, `Rides can be up to ${MAX_TRIP_KM} km.`);
    const qt = await quote(body.vehicleType, pickup, dropoff);
    return tx((s) => {
      need(!Object.values(s.trips).some((t) => t.riderId === riderId && !isTerminal(t)), 409, 'You already have a ride in progress.');
      const now = new Date().toISOString();
      const t: DemoTrip = {
        id: crypto.randomUUID(), riderId, vehicleType: body.vehicleType, pickup, dropoff, status: 'REQUESTED',
        fare: { totalFare: qt.totalFare, currency: 'INR', surgeMultiplier: qt.surgeMultiplier, distanceKm: qt.distanceKm,
                durationMinutes: qt.durationMinutes, estimated: qt.routeSource !== 'road' },
        paymentMethod: (body.paymentMethod ?? 'UPI') as PaymentMethod, otp: String(Math.floor(1000 + Math.random() * 9000)),
        driverId: null, pickupEtaMinutes: null, failureReason: null, rating: null, offer: null,
        createdAt: now, updatedAt: now, version: 0, declined: [],
      };
      s.trips[t.id] = t;
      ensureFleet(s, pickup, [t.vehicleType]);
      return view(t, me);
    });
  }

  if (!id) {
    const s = load();
    const offeredTo = q.get('offeredTo');
    if (offeredTo) {
      asDriver(offeredTo);
      return Object.values(s.trips).filter((t) => t.status === 'REQUESTED' && t.offer?.driverId === offeredTo
        && Date.parse(t.offer.expiresAt) > Date.now()).map((t) => view(t, me));
    }
    const riderId = q.get('riderId'), driverId = q.get('driverId');
    if (riderId) need(me.sub === riderId || isAdmin(me));
    else if (driverId) asDriver(driverId);
    else need(isAdmin(me));
    const active = q.get('active');
    return Object.values(s.trips)
      .filter((t) => (!riderId || t.riderId === riderId) && (!driverId || t.driverId === driverId)
        && (active == null || (active === 'true') === !isTerminal(t)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Number(q.get('limit') ?? 50))
      .map((t) => view(t, me));
  }

  return tx((s) => {
    const t = getTrip(s, id);
    const done = () => { touch(t); return view(t, me); };
    switch (action) {
      case undefined:
        need(me.sub === t.riderId || me.sub === t.driverId || me.sub === t.offer?.driverId || isAdmin(me));
        return view(t, me);
      case 'accept': {
        const driverId = body.driverId ?? me.sub;
        asDriver(driverId);
        if (t.status !== 'REQUESTED' || t.offer?.driverId !== driverId || Date.parse(t.offer!.expiresAt) < Date.now()) {
          return fail(409, 'This ride is no longer available.');
        }
        assign(s, t, driverId);
        return done();
      }
      case 'decline': {
        const driverId = body.driverId ?? me.sub;
        asDriver(driverId);
        if (t.offer?.driverId === driverId) {
          if (t.forDriver) { delete s.trips[t.id]; s.riderAskedAt[driverId] = Date.now(); return view(t, me); }
          t.declined.push(driverId);
          t.offer = null;
        }
        return done();
      }
      case 'start':
        asDriver(t.driverId ?? '');
        if (t.status !== 'DRIVER_ASSIGNED') return fail(409, 'This ride cannot be started now.');
        if (String(body.otp ?? '').trim() !== t.otp) return fail(422, 'Wrong OTP. Ask the traveller for the 4-digit code.');
        t.status = 'IN_PROGRESS';
        return done();
      case 'complete': {
        asDriver(t.driverId ?? '');
        if (t.status !== 'IN_PROGRESS') return fail(409, 'Only a ride in progress can be ended.');
        t.status = 'COMPLETED';
        if (t.forDriver) t.rating = 5; // the simulated traveller is happy
        freeDriver(s, t);
        audit(s, me.sub, 'ride.complete', t.id);
        return done();
      }
      case 'cancel': {
        if (body.driverId) {
          asDriver(body.driverId);
          if (t.status !== 'DRIVER_ASSIGNED' || t.driverId !== body.driverId) return fail(409, 'This ride cannot be cancelled now.');
          t.failureReason = 'RIDER_NO_SHOW';
        } else if (me.sub === t.riderId) {
          if (t.status === 'IN_PROGRESS') return fail(409, 'A ride in progress cannot be cancelled. Ask the driver to end it.');
          t.failureReason = 'RIDER_CANCELLED';
        } else {
          need(isAdmin(me));
          t.failureReason = 'SUPPORT_CANCELLED';
          audit(s, me.sub, 'ride.support-cancel', t.id);
        }
        if (isTerminal(t)) return fail(409, 'This ride is already over.');
        t.status = 'CANCELLED';
        t.offer = null;
        freeDriver(s, t);
        return done();
      }
      case 'rating': {
        need(me.sub === t.riderId);
        const stars = Number(body.stars);
        if (t.status !== 'COMPLETED' || !(stars >= 1 && stars <= 5)) return fail(400, 'Rate a completed ride with 1 to 5 stars.');
        t.rating = stars;
        const d = t.driverId ? s.drivers[t.driverId] : undefined;
        if (d) d.rating = Math.round(((d.rating * 9 + stars) / 10) * 10) / 10;
        return done();
      }
    }
    return fail(404, 'No such ride action');
  });
}

function driversApi(method: string, seg: string[], q: URLSearchParams, body: any, me: Caller) {
  const [id, sub] = seg;
  const own = (driverId: string) => need(me.sub === driverId || isAdmin(me));
  if (!id) { need(isAdmin(me)); return Object.values(load().drivers).map((d) => driverView(d)); }
  if (id === 'suspended') { need(isAdmin(me)); return load().suspended; }
  if (id === 'nearby') {
    const p = { lat: num(q, 'lat'), lon: num(q, 'lon') }, type = q.get('vehicleType') as VehicleType;
    const radius = Number(q.get('radiusKm') ?? 5), limit = Number(q.get('limit') ?? 30);
    return tx((s) => {
      ensureFleet(s, p);
      return Object.values(s.drivers)
        .filter((d) => d.vehicleType === type && d.status === 'AVAILABLE' && !s.suspended.includes(d.id) && (d.bot || Date.now() - d.lastSeen < 60_000))
        .map((d): NearbyDriver => ({ driverId: d.id, latitude: d.lat, longitude: d.lon, distanceKm: Math.round(geo.haversineKm(p, d) * 100) / 100,
                                     rating: d.rating, vehicleType: d.vehicleType }))
        .filter((d) => d.distanceKm <= radius).sort((a, b) => a.distanceKm - b.distanceKm).slice(0, limit);
    });
  }
  if (id === 'for-trip') {
    const s = load();
    const t = getTrip(s, sub);
    need(me.sub === t.riderId || isAdmin(me));
    const d = t.driverId ? s.drivers[t.driverId] : undefined;
    if (!d) return fail(404, 'No driver yet');
    return driverView(d, t.status === 'DRIVER_ASSIGNED' || t.status === 'IN_PROGRESS');
  }
  return tx((s) => {
    const d = s.drivers[id];
    switch (sub) {
      case undefined:
        if (method === 'DELETE') { own(id); delete s.drivers[id]; audit(s, me.sub, 'partner.delete', id); return undefined; }
        own(id);
        return d ? driverView(d) : fail(404, 'No such partner');
      case 'location': {
        own(id);
        const next: DemoDriver = d ?? { id, vehicleType: body.vehicleType, status: 'OFFLINE', lat: 0, lon: 0, rating: body.rating ?? 4.8,
                                        lastSeen: 0, currentTrip: null, name: null, vehicleNumber: null, bot: false };
        Object.assign(next, { lat: body.latitude, lon: body.longitude, lastSeen: Date.now(), vehicleType: body.vehicleType ?? next.vehicleType,
                              name: body.name ?? next.name, vehicleNumber: body.vehicleNumber ?? next.vehicleNumber });
        s.drivers[id] = next;
        return { status: next.status };
      }
      case 'status': {
        own(id);
        if (!d) return fail(404, 'Send a location first');
        if (body.status === 'AVAILABLE' && s.suspended.includes(id)) return fail(403, 'Your Safar partner account is suspended. Please contact Safar support.');
        if (d.status === 'BUSY' && body.status !== 'BUSY') return fail(409, 'Finish your ride first.');
        d.status = body.status;
        d.lastSeen = Date.now();
        if (d.status === 'AVAILABLE') ensureFleet(s, d, [d.vehicleType], 3);
        return undefined;
      }
      case 'suspension':
        need(isAdmin(me));
        if (method === 'PUT') {
          if (!s.suspended.includes(id)) s.suspended.push(id);
          if (d && d.status === 'AVAILABLE') d.status = 'OFFLINE';
          audit(s, me.sub, 'partner.suspend', id);
        } else {
          s.suspended = s.suspended.filter((x) => x !== id);
          audit(s, me.sub, 'partner.reinstate', id);
        }
        return undefined;
    }
    return fail(404, 'No such endpoint');
  });
}
