import { useEffect, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import { Marker, Polyline, type MarkerProps } from 'react-leaflet';
import { api, type GeoPoint, type RoadRoute } from './api';

// Road routes for the maps: fetched from our routing endpoint (OSRM behind it), cached per start/end.

const cache = new Map<string, Promise<RoadRoute>>();
const key = (a: GeoPoint, b: GeoPoint) => `${a.lat.toFixed(4)},${a.lon.toFixed(4)}:${b.lat.toFixed(4)},${b.lon.toFixed(4)}`;

export function fetchRoute(from: GeoPoint, to: GeoPoint): Promise<RoadRoute> {
  const k = key(from, to);
  let p = cache.get(k);
  if (!p) {
    p = api.route(from, to).catch((e) => { cache.delete(k); throw e; });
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

/**
 * Where `pos` sits on the path: the nearest segment, the point on it, and how far off the road `pos` is.
 * Searching from `fromIndex` keeps a vehicle from snapping back onto an earlier, overlapping part of the route.
 */
export function locate(points: [number, number][], pos: [number, number], fromIndex = 0) {
  let best = { index: fromIndex, point: points[fromIndex] ?? pos, offMetres: Infinity };
  for (let i = Math.max(0, fromIndex); i < points.length - 1; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const k = Math.cos(a[0] * Math.PI / 180);
    const dx = (b[1] - a[1]) * k, dy = b[0] - a[0];
    const px = (pos[1] - a[1]) * k, py = pos[0] - a[0];
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len));
    const q: [number, number] = [a[0] + dy * t, a[1] + (b[1] - a[1]) * t];
    const off = metres(q, pos);
    if (off < best.offMetres) best = { index: i, point: q, offMetres: off };
  }
  return best;
}

/** The part of the route still ahead of `pos`, starting at `pos`. */
export function remaining(points: [number, number][], pos: [number, number]): [number, number][] {
  if (points.length < 2) return [pos, ...points];
  const { index } = locate(points, pos);
  return [pos, ...points.slice(index + 1)];
}

export const pathKm = (points: [number, number][]) =>
  points.reduce((s, p, i) => (i === 0 ? 0 : s + metres(points[i - 1], p)), 0) / 1000;

/**
 * The road route from `from` to `to`. `from` may move (a driver on the way): the route is kept as long as
 * the vehicle stays within ~150 m of it, and fetched afresh from where it is once it leaves the road we drew.
 * Returns the route plus the part still ahead.
 */
export function useRoute(from: GeoPoint | null | undefined, to: GeoPoint | null | undefined) {
  const [route, setRoute] = useState<{ forTo: string; data: RoadRoute }>();
  const inFlight = useRef<string>();
  const toKey = to ? `${to.lat.toFixed(5)},${to.lon.toFixed(5)}` : '';
  const fromPt: [number, number] | null = from ? [from.lat, from.lon] : null;

  const current = route && route.forTo === toKey ? route.data : undefined;
  const off = current && fromPt ? locate(current.points, fromPt).offMetres : Infinity;
  const needsFetch = !!(from && to) && (!current || (current.source === 'road' ? off > 150 : off > 30));
  const fetchKey = needsFetch && from ? `${key(from, to!)}` : '';

  useEffect(() => {
    if (!fetchKey || !from || !to || inFlight.current === fetchKey) return;
    inFlight.current = fetchKey;
    let alive = true;
    fetchRoute(from, to)
      .then((data) => { if (alive) setRoute({ forTo: toKey, data }); })
      .catch(() => { /* keep the last route; the next move retries */ })
      .finally(() => { if (inFlight.current === fetchKey) inFlight.current = undefined; });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey]);

  const ahead = current && fromPt ? remaining(current.points, fromPt) : current?.points;
  return { route: current, ahead, aheadKm: ahead ? pathKm(ahead) : undefined };
}

/**
 * A route drawn like the ride apps do: a dark casing under a glowing coloured line, with light "flow" dashes
 * travelling towards the destination. Dashed and still when only estimated.
 */
export function RouteLine({ points, color = '#ff6a5e', estimated = false, weight = 5 }: {
  points?: [number, number][]; color?: string; estimated?: boolean; weight?: number;
}) {
  if (!points || points.length < 2) return null;
  return (
    <>
      {!estimated && <Polyline positions={points} interactive={false}
                               pathOptions={{ color: '#080a14', weight: weight + 5, opacity: 0.75, lineCap: 'round', lineJoin: 'round' }} />}
      <Polyline positions={points} interactive={false}
                pathOptions={{ color, weight, opacity: 0.95, lineCap: 'round', lineJoin: 'round',
                               dashArray: estimated ? '2 9' : undefined, className: 'route-line' }} />
      {!estimated && <Polyline positions={points} interactive={false}
                               pathOptions={{ color: '#fff', weight: Math.max(2, weight - 3), opacity: 0.85, lineCap: 'round',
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
