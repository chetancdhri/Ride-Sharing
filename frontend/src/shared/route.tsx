import { useEffect, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import { Marker, Polyline, type MarkerProps } from 'react-leaflet';
import { api, type GeoPoint, type RoadRoute, type RouteStep } from './api';

// Road routes for the maps: fetched from our routing endpoint (Google Routes or OSRM behind it), cached per
// start, end and the way the vehicle faces.

const cache = new Map<string, Promise<RoadRoute>>();
const key = (a: GeoPoint, b: GeoPoint, heading?: number | null) =>
  `${a.lat.toFixed(4)},${a.lon.toFixed(4)}:${b.lat.toFixed(4)},${b.lon.toFixed(4)}${heading == null ? '' : `:h${Math.round(heading / 30) % 12}`}`;

export function fetchRoute(from: GeoPoint, to: GeoPoint, heading?: number | null): Promise<RoadRoute> {
  const k = key(from, to, heading);
  let p = cache.get(k);
  if (!p) {
    p = api.route(from, to, heading).catch((e) => { cache.delete(k); throw e; });
    cache.set(k, p);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return p;
}

/** Metres between two points (equirectangular: plenty accurate within a city). */
export function metres(a: [number, number], b: [number, number]): number {
  const x = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
  const y = b[0] - a[0];
  return Math.sqrt(x * x + y * y) * 111_195;
}

/** Compass bearing from `a` to `b` in degrees (0 = north, 90 = east). */
export function bearing(a: [number, number], b: [number, number]): number {
  const x = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
  const y = b[0] - a[0];
  return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
}

/** The signed smallest turn from angle `a` to angle `b`, in degrees (-180..180). */
export const angleDiff = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/**
 * Where `pos` sits on the path: the nearest segment, the point on it, and how far off the road `pos` is.
 * Searching from `fromIndex` keeps a vehicle from snapping back onto an earlier, overlapping part of the route.
 */
export function locate(points: [number, number][], pos: [number, number], fromIndex = 0) {
  let best = { index: fromIndex, point: points[fromIndex] ?? pos, offMetres: Infinity };
  for (let i = Math.max(0, fromIndex); i < points.length - 1; i++) {
    const q = project(points[i], points[i + 1], pos);
    const off = metres(q, pos);
    if (off < best.offMetres) best = { index: i, point: q, offMetres: off };
  }
  return best;
}

/** The point on segment a→b nearest to `pos`. */
function project(a: [number, number], b: [number, number], pos: [number, number]): [number, number] {
  const k = Math.cos(a[0] * Math.PI / 180);
  const dx = (b[1] - a[1]) * k, dy = b[0] - a[0];
  const px = (pos[1] - a[1]) * k, py = pos[0] - a[0];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len));
  return [a[0] + dy * t, a[1] + (b[1] - a[1]) * t];
}

/**
 * Like `locate`, but where the road passes the same place twice (out and back, a flyover above a service road)
 * it keeps the earliest match that is nearly as close, so a vehicle never jumps ahead to the return leg.
 */
export function locateForward(points: [number, number][], pos: [number, number], fromIndex = 0) {
  const best = locate(points, pos, fromIndex);
  for (let i = Math.max(0, fromIndex); i < best.index; i++) {
    const q = project(points[i], points[i + 1], pos);
    const off = metres(q, pos);
    if (off <= best.offMetres + 8) return { index: i, point: q, offMetres: off };
  }
  return best;
}

/** Distance from the start of the path to each of its points, in metres. */
const cumulativeCache = new WeakMap<[number, number][], number[]>();
export function cumulative(points: [number, number][]): number[] {
  let c = cumulativeCache.get(points);
  if (!c) {
    c = [0];
    for (let i = 1; i < points.length; i++) c.push(c[i - 1] + metres(points[i - 1], points[i]));
    cumulativeCache.set(points, c);
  }
  return c;
}

/** Where each manoeuvre sits along the route, in metres from its start. */
const stepCache = new WeakMap<RoadRoute, { step: RouteStep; along: number }[]>();
function stepsAlong(route: RoadRoute) {
  let out = stepCache.get(route);
  if (!out) {
    const cum = cumulative(route.points);
    let from = 0;
    out = (route.steps ?? []).map((step) => {
      const at = locate(route.points, [step.lat, step.lon], from);
      from = at.index;
      return { step, along: cum[at.index] + metres(route.points[at.index], at.point) };
    });
    stepCache.set(route, out);
  }
  return out;
}

/** The part of the route still ahead of `pos`, starting at `pos`. */
export function remaining(points: [number, number][], pos: [number, number]): [number, number][] {
  if (points.length < 2) return [pos, ...points];
  const { index } = locate(points, pos);
  return [pos, ...points.slice(index + 1)];
}

export const pathKm = (points: [number, number][]) =>
  points.reduce((s, p, i) => (i === 0 ? 0 : s + metres(points[i - 1], p)), 0) / 1000;

/** How close (metres) the vehicle must be to the route to be drawn on the road. */
export const SNAP_METRES = 35;

export interface RouteProgress {
  /** The vehicle's position on the road (within SNAP_METRES of the route), else undefined. */
  snapped?: [number, number];
  /** Metres between the reported position and the route. */
  offMetres: number;
  /** Direction of the road at the vehicle, degrees from north (looked a little ahead, so it is steady). */
  roadBearing?: number;
  /** Metres driven along the route so far. */
  along: number;
  /** The next manoeuvre and how far away it is. */
  next?: { step: RouteStep; inMetres: number };
  /** The manoeuvre right after `next`, when it follows closely ("then turn right"). */
  then?: RouteStep;
}

/**
 * The road route from `from` to `to`. `from` may move (a driver on the way): the route is kept while the vehicle
 * stays on it, and fetched afresh, facing the way the vehicle is heading, once it is ~50 m off the road we drew.
 * Returns the route, the part still ahead (starting on the road, at the vehicle) and the vehicle's progress.
 */
export function useRoute(from: GeoPoint | null | undefined, to: GeoPoint | null | undefined,
                         options: { heading?: number | null } = {}) {
  const [route, setRoute] = useState<{ forTo: string; data: RoadRoute }>();
  const inFlight = useRef<string>();
  const progressRef = useRef<{ route?: RoadRoute; index: number }>({ index: 0 });
  const toKey = to ? `${to.lat.toFixed(5)},${to.lon.toFixed(5)}` : '';
  const fromPt: [number, number] | null = from ? [from.lat, from.lon] : null;

  const current = route && route.forTo === toKey ? route.data : undefined;
  if (progressRef.current.route !== current) progressRef.current = { route: current, index: 0 };
  const at = current && fromPt && current.points.length > 1
    ? locateForward(current.points, fromPt, Math.max(0, progressRef.current.index - 2)) : undefined;
  // Moved backwards past where the search starts: look over the whole route again.
  const where = at && at.offMetres > SNAP_METRES && progressRef.current.index > 0
    ? locateForward(current!.points, fromPt!, 0) : at;
  if (where && where.offMetres <= SNAP_METRES) progressRef.current.index = where.index;
  const off = where?.offMetres ?? Infinity;
  const needsFetch = !!(from && to) && (!current || (current.source === 'road' ? off > 50 : off > 30));
  const fetchKey = needsFetch && from ? key(from, to!) : '';
  const headingRef = useRef(options.heading);
  headingRef.current = options.heading;

  useEffect(() => {
    if (!fetchKey || !from || !to || inFlight.current === fetchKey) return;
    inFlight.current = fetchKey;
    let alive = true;
    // The first route has no heading (the driver may turn round at the start); re-routes face the way they go.
    fetchRoute(from, to, current ? headingRef.current : undefined)
      .then((data) => { if (alive) setRoute({ forTo: toKey, data }); })
      .catch(() => { /* keep the last route; the next move retries */ })
      .finally(() => { if (inFlight.current === fetchKey) inFlight.current = undefined; });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey]);

  let ahead = current?.points;
  let progress: RouteProgress | undefined;
  if (current && fromPt && where) {
    const onRoad = where.offMetres <= SNAP_METRES;
    const start = onRoad ? where.point : fromPt;
    ahead = [start, ...current.points.slice(where.index + 1)];
    const cum = cumulative(current.points);
    const along = cum[where.index] + metres(current.points[where.index], where.point);
    const look = pointAlong(ahead, 25).point;
    const steps = stepsAlong(current).filter((s) => s.step.maneuver !== 'depart' && s.along > along + 3);
    progress = {
      snapped: onRoad ? where.point : undefined,
      offMetres: where.offMetres,
      roadBearing: metres(start, look) > 2 ? bearing(start, look) : undefined,
      along,
      next: steps[0] && { step: steps[0].step, inMetres: steps[0].along - along },
      then: steps[1] && steps[1].along - steps[0].along < 150 ? steps[1].step : undefined,
    };
  }
  const aheadKm = ahead ? pathKm(ahead) : undefined;
  const aheadMinutes = current && aheadKm !== undefined && current.distanceKm > 0
    ? Math.max(1, Math.round(current.durationMinutes * Math.min(1, aheadKm / current.distanceKm))) : undefined;
  // Where the road ends short of the pin (a lane the map doesn't have): a dotted walk to the exact spot.
  const end = current?.points[current.points.length - 1];
  const tail: [number, number][] | undefined = end && to && metres(end, [to.lat, to.lon]) > 8 ? [end, [to.lat, to.lon]] : undefined;
  return { route: current, ahead, aheadKm, aheadMinutes, progress, tail };
}

/** A dotted grey link (route end to the exact pin, or a vehicle off the road to it). */
export function Connector({ points }: { points?: [number, number][] }) {
  if (!points || points.length < 2) return null;
  return <Polyline positions={points} interactive={false}
                   pathOptions={{ color: '#475569', weight: 3, opacity: 0.8, dashArray: '1 7', lineCap: 'round' }} />;
}

/**
 * A route drawn like the ride apps do: a white casing under a coloured line, with light "flow" dashes
 * travelling towards the destination. Dashed and still when only estimated.
 */
export function RouteLine({ points, color = '#1a56db', estimated = false, weight = 5 }: {
  points?: [number, number][]; color?: string; estimated?: boolean; weight?: number;
}) {
  if (!points || points.length < 2) return null;
  return (
    <>
      {!estimated && <Polyline positions={points} interactive={false}
                               pathOptions={{ color: '#ffffff', weight: weight + 4, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }} />}
      <Polyline positions={points} interactive={false}
                pathOptions={{ color, weight, opacity: 0.95, lineCap: 'round', lineJoin: 'round',
                               dashArray: estimated ? '2 9' : undefined, className: 'route-line' }} />
      {!estimated && <Polyline positions={points} interactive={false}
                               pathOptions={{ color: '#fff', weight: Math.max(2, weight - 3), opacity: 0.6, lineCap: 'round',
                                              className: 'route-flow' }} />}
    </>
  );
}

/**
 * A marker that glides to each new position instead of jumping, so vehicles reporting every second or two
 * move continuously. Long jumps (a new trip, a teleport) snap.
 */
export function MovingMarker({ position, duration = 1000, children, ...props }:
  Omit<MarkerProps, 'position'> & { position: [number, number]; duration?: number; children?: ReactNode }) {
  const ref = useRef<L.Marker>(null);
  const [initial] = useState(position);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    const from = m.getLatLng();
    const to = L.latLng(position[0], position[1]);
    if (from.equals(to)) return;
    if (from.distanceTo(to) > 1500 || document.hidden) { m.setLatLng(to); return; }
    let raf = 0;
    const start = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / duration);
      m.setLatLng([from.lat + (to.lat - from.lat) * k, from.lng + (to.lng - from.lng) * k]);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [position[0], position[1], duration]);
  return <Marker ref={ref} position={initial} {...props}>{children}</Marker>;
}

export interface GpsFix { lat: number; lon: number; accuracy: number; heading: number | null; speedKmh: number | null; at: number }

/** Why the browser can't give us a location, in words a driver or rider can act on. */
export function gpsProblem(code?: number): string {
  if (!('geolocation' in navigator)) return 'This browser has no location support.';
  if (!window.isSecureContext) {
    return 'Location needs a secure page. Open Safar on localhost on this computer, or start ./run.sh phone and open the https:// address it prints on your phone.';
  }
  if (code === 1) return 'Location permission is blocked. Allow location for this site in the browser settings, then try again.';
  if (code === 3) return 'Still waiting for a GPS fix. Move near a window or outdoors.';
  return 'Your location is not available right now (location services off?).';
}

/** Live device location while `enabled`: navigator.geolocation.watchPosition with high accuracy. */
export function useGps(enabled: boolean) {
  const [fix, setFix] = useState<GpsFix>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!enabled) { setError(undefined); return; }
    if (!('geolocation' in navigator) || !window.isSecureContext) { setError(gpsProblem()); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setError(undefined);
        setFix({
          lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy,
          heading: p.coords.heading, speedKmh: p.coords.speed == null ? null : p.coords.speed * 3.6, at: p.timestamp,
        });
      },
      (e) => setError(gpsProblem(e.code)),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled]);
  return { fix, error };
}

/** One-off location (the traveller's "use my location"). */
export function currentPosition(): Promise<GeoPoint> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator) || !window.isSecureContext) { reject(new Error(gpsProblem())); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, label: 'Your location' }),
      (e) => reject(new Error(gpsProblem(e.code))),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  });
}

/** The point `distance` metres along a path (the end if the path is shorter). */
export function pointAlong(points: [number, number][], distance: number): { point: [number, number]; done: boolean } {
  let left = distance;
  for (let i = 1; i < points.length; i++) {
    const seg = metres(points[i - 1], points[i]);
    if (seg >= left && seg > 0) {
      const k = left / seg;
      const [a, b] = [points[i - 1], points[i]];
      return { point: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], done: false };
    }
    left -= seg;
  }
  return { point: points[points.length - 1], done: true };
}
