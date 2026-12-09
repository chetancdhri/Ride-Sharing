// Map services for the browser-only demo, called straight from the page (both allow cross-origin requests):
// road routes from the public OSRM server and place search from Photon (OpenStreetMap data), as pricing-service
// does. If either is unreachable the demo carries on: straight-line route estimates and an offline city search.
import type { City, GeoPoint, Place, RoadRoute, RouteStep } from '../shared/api';
import { CITIES } from './cities';

const OSRM = 'https://router.project-osrm.org';
const PHOTON = 'https://photon.komoot.io';
const INDIA_BBOX = '68.1,6.5,97.5,37.1';
const TRAFFIC_FACTOR = 1.6; // OSRM times assume empty roads
const ROAD_FACTOR = 1.3;
const FALLBACK_KMH = 22;

export function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

/** A point `metres` away from `p` in compass direction `deg`. */
export function offset(p: { lat: number; lon: number }, metres: number, deg: number): GeoPoint {
  const r = deg * Math.PI / 180;
  return {
    lat: p.lat + (metres * Math.cos(r)) / 111_195,
    lon: p.lon + (metres * Math.sin(r)) / (111_195 * Math.cos(p.lat * Math.PI / 180)),
  };
}

async function getJson(url: string, timeoutMs = 6000): Promise<any> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

// ---------- routes ----------

const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

function maneuverName(type: string, modifier?: string): string {
  const side = (modifier ?? '').replace(' ', '-');
  const dir = side.includes('left') ? 'left' : side.includes('right') ? 'right' : '';
  switch (type) {
    case 'depart': case 'arrive': return type;
    case 'roundabout': case 'rotary': case 'roundabout turn': case 'exit roundabout': case 'exit rotary':
      return `roundabout-${dir || 'right'}`;
    case 'merge': return dir ? `merge-${dir}` : 'merge';
    case 'on ramp': case 'off ramp': return dir ? `ramp-${dir}` : 'ramp';
    case 'fork': return dir ? `fork-${dir}` : 'fork';
    default:
      if (side === 'uturn') return 'uturn';
      if (side === 'straight' || side === '') return 'straight';
      return side.startsWith('slight') || side.startsWith('sharp') ? side : `turn-${side}`;
  }
}

function turnWords(modifier: string) {
  return ({ uturn: 'Make a U-turn', 'slight left': 'Bear left', 'slight right': 'Bear right', 'sharp left': 'Turn sharp left',
    'sharp right': 'Turn sharp right', left: 'Turn left', right: 'Turn right' } as Record<string, string>)[modifier] ?? 'Continue';
}

function instruction(type: string, modifier: string | undefined, road: string, exit?: number): string {
  const onto = road ? ` onto ${road}` : '';
  const mod = modifier ?? '';
  const side = mod.includes('left') ? 'left' : 'right';
  switch (type) {
    case 'depart': return road ? `Head along ${road}` : 'Start driving';
    case 'arrive': return 'You have arrived';
    case 'roundabout': case 'rotary': case 'roundabout turn':
      return exit ? `At the roundabout, take the ${ordinal(exit)} exit${onto}` : `Enter the roundabout${onto}`;
    case 'exit roundabout': case 'exit rotary': return `Exit the roundabout${onto}`;
    case 'merge': return `Merge${onto}`;
    case 'on ramp': return `Take the ramp${mod ? ` on the ${side}` : ''}${onto}`;
    case 'off ramp': return `Take the exit${mod ? ` on the ${side}` : ''}${onto}`;
    case 'fork': return `Keep ${side} at the fork${onto}`;
    case 'end of road': return `Turn ${side} at the end of the road${onto}`;
    case 'new name': case 'continue': return !mod || mod === 'straight' ? `Continue${onto}` : turnWords(mod) + onto;
    default: return !mod || mod === 'straight' ? `Continue straight${onto}` : turnWords(mod) + onto;
  }
}

/** A straight line with road-factor distance, when no routing engine answers. */
export function estimateRoute(from: GeoPoint, to: GeoPoint): RoadRoute {
  const km = haversineKm(from, to) * ROAD_FACTOR;
  return { distanceKm: Math.round(km * 100) / 100, durationMinutes: Math.max(1, Math.ceil(km / FALLBACK_KMH * 60)),
           points: [[from.lat, from.lon], [to.lat, to.lon]], source: 'estimate', steps: [] };
}

const routeCache = new Map<string, Promise<RoadRoute>>();

export function route(from: GeoPoint, to: GeoPoint, heading?: number | null): Promise<RoadRoute> {
  const key = `${from.lat.toFixed(5)},${from.lon.toFixed(5)};${to.lat.toFixed(5)},${to.lon.toFixed(5)};${heading == null ? '' : Math.round(heading / 30)}`;
  let p = routeCache.get(key);
  if (!p) {
    p = osrmRoute(from, to, heading).catch(() => estimateRoute(from, to));
    routeCache.set(key, p);
    if (routeCache.size > 300) routeCache.delete(routeCache.keys().next().value!);
  }
  return p;
}

async function osrmRoute(from: GeoPoint, to: GeoPoint, heading?: number | null): Promise<RoadRoute> {
  const coords = `${from.lon.toFixed(6)},${from.lat.toFixed(6)};${to.lon.toFixed(6)},${to.lat.toFixed(6)}`;
  const base = `${OSRM}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=true`;
  let body = heading == null ? null : await getJson(`${base}&bearings=${Math.round(heading) % 360},60;`).catch(() => null);
  if (!body || body.code !== 'Ok') body = await getJson(base);
  if (body.code !== 'Ok' || !body.routes?.length) throw new Error(body.code ?? 'no route');
  const r = body.routes[0];
  const points = (r.geometry.coordinates as [number, number][]).map(([lon, lat]) => [lat, lon] as [number, number]);
  const steps: RouteStep[] = [];
  for (const leg of r.legs ?? []) {
    for (const s of leg.steps ?? []) {
      const m = s.maneuver ?? {};
      if (m.type === 'notification') continue;
      const road = (s.name || s.ref || '').trim();
      steps.push({ lat: m.location[1], lon: m.location[0], maneuver: maneuverName(m.type, m.modifier),
                   instruction: instruction(m.type, m.modifier, road, m.exit), road, distanceMeters: Math.round(s.distance ?? 0) });
    }
  }
  return { distanceKm: Math.round(r.distance / 10) / 100, durationMinutes: Math.max(1, Math.round(r.duration * TRAFFIC_FACTOR / 60)),
           points, source: 'road', steps };
}

// ---------- places ----------

function toPlace(p: any, lat: number, lon: number): Place {
  const t = (k: string) => String(p[k] ?? '').trim();
  const first = (...v: string[]) => v.find((x) => x) ?? '';
  const house = t('housenumber'), street = t('street');
  const locality = first(t('locality'), t('district'));
  const city = first(t('city'), t('county'));
  const state = t('state');
  const name = first(t('name'), house && street ? `${house}, ${street}` : '', street, locality, city, state);
  const parts = new Set<string>();
  for (const s of [house ? `${house}, ${street}` : street, locality, city, state, t('postcode')]) {
    if (s && s.toLowerCase() !== name.toLowerCase()) parts.add(s);
  }
  const kind = t('osm_value').replace(/_/g, ' ');
  return { name, address: [...parts].join(', '), city: city || null, state: state || null, lat, lon,
           kind: kind || t('type'), source: 'osm' };
}

function parsePhoton(body: any, limit: number): Place[] {
  const out: Place[] = [];
  const seen = new Set<string>();
  for (const f of body?.features ?? []) {
    const p = f.properties ?? {};
    if (String(p.countrycode ?? '').toUpperCase() !== 'IN') continue;
    const [lon, lat] = f.geometry?.coordinates ?? [];
    if (lat == null) continue;
    const place = toPlace(p, lat, lon);
    if (!place.name || seen.has(`${place.name}|${place.address}`)) continue;
    seen.add(`${place.name}|${place.address}`);
    out.push(place);
    if (out.length >= limit) break;
  }
  return out;
}

const cityPlace = (c: City): Place => ({ name: c.name, address: `${c.state}, India`, city: c.name, state: c.state,
  lat: c.lat, lon: c.lon, kind: 'city', source: 'offline' });

/** The nearest major city: for offline answers and number plates. */
export function nearestCity(p: { lat: number; lon: number }): City {
  return CITIES.reduce((best, c) => (haversineKm(p, c) < haversineKm(p, best) ? c : best), CITIES[0]);
}

export async function search(q: string, near: GeoPoint | null, limit: number): Promise<Place[]> {
  const params = new URLSearchParams({ q, limit: String(Math.min(limit * 2, 20)), lang: 'en', bbox: INDIA_BBOX });
  if (near) { params.set('lat', near.lat.toFixed(6)); params.set('lon', near.lon.toFixed(6)); }
  try {
    return parsePhoton(await getJson(`${PHOTON}/api/?${params}`), limit);
  } catch {
    const ql = q.toLowerCase();
    return CITIES.filter((c) => `${c.name} ${c.state}`.toLowerCase().includes(ql)).slice(0, limit).map(cityPlace);
  }
}

export async function reverse(p: GeoPoint): Promise<Place> {
  try {
    const params = new URLSearchParams({ lat: p.lat.toFixed(6), lon: p.lon.toFixed(6), lang: 'en', limit: '1' });
    const [hit] = parsePhoton(await getJson(`${PHOTON}/reverse?${params}`), 1);
    if (hit) return { ...hit, lat: p.lat, lon: p.lon }; // the pin stays exactly where it was put
  } catch { /* offline below */ }
  const c = nearestCity(p);
  return { name: `Near ${c.name}`, address: `${c.name}, ${c.state}`, city: c.name, state: c.state, lat: p.lat, lon: p.lon,
           kind: 'point', source: 'offline' };
}

export async function nearby(p: GeoPoint, limit: number): Promise<Place[]> {
  try {
    const params = new URLSearchParams({ lat: p.lat.toFixed(6), lon: p.lon.toFixed(6), lang: 'en', limit: String(limit), radius: '1' });
    return parsePhoton(await getJson(`${PHOTON}/reverse?${params}`), limit);
  } catch {
    return [];
  }
}

export const cities = () => CITIES;
