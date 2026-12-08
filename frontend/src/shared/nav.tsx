import { useEffect, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import { Marker, useMap } from 'react-leaflet';
import type { GeoPoint, RouteStep, VehicleType } from './api';
import { angleDiff, bearing, locate, metres, pointAlong } from './route';
import { driverGlyph } from './icons';
import { canRotate, getBearing, screenOffsetToContainer, setBearing, visiblePadding, visibleSize } from './rotation';

// Turn-by-turn style live tracking: a vehicle that drives along the road and turns to face where it goes,
// a camera that follows it heading-up (like a car navigation screen), and the next-turn banner.

/** The vehicle as last drawn: shared by the marker (which writes it every frame) and the camera (which reads it). */
export interface VehicleTrack { lat: number; lon: number; heading: number; speed: number; at: number }

export function useVehicleTrack() {
  return useRef<VehicleTrack | null>(null);
}

type TrackRef = ReturnType<typeof useVehicleTrack>;

const iconCache = new Map<string, L.DivIcon>();

/**
 * 'nav': the driver's own navigation arrow (a blue chevron on a white puck, pointing the way the vehicle faces).
 * 'vehicle': the round vehicle marker the rider sees, with a small pointer showing the way it is going.
 */
function vehicleIcon(variant: 'nav' | 'vehicle', type: VehicleType, color: string): L.DivIcon {
  const k = `${variant}|${type}|${color}`;
  let icon = iconCache.get(k);
  if (!icon) {
    const size = variant === 'nav' ? 54 : 52;
    const html = variant === 'nav'
      ? `<div class="vm vm-nav"><div class="vm-halo"></div><div class="vm-rot">
           <svg viewBox="0 0 48 48" width="46" height="46" aria-hidden="true">
             <circle cx="24" cy="24" r="19" fill="#fff"/>
             <path d="M24 9.5 35 36.5 24 30.5 13 36.5Z" fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>
           </svg></div></div>`
      : `<div class="vm vm-veh"><div class="vm-rot"><span class="vm-pointer" style="border-bottom-color:${color}"></span></div>
           <div class="veh veh-hl" style="background:${color};width:36px;height:36px">
             <svg viewBox="0 0 24 24" width="21" height="21">${driverGlyph(type)}</svg></div></div>`;
    icon = L.divIcon({ className: 'vm-icon', iconSize: [size, size], iconAnchor: [size / 2, size / 2], tooltipAnchor: [size / 2 - 6, 0], html });
    iconCache.set(k, icon);
  }
  return icon;
}

/**
 * A live vehicle. Between position updates it drives along `path` (the road route) rather than cutting across
 * blocks, at a steady speed, and turns smoothly to face its direction of travel; on the driver's heading-up map
 * the arrow still points the right way on screen. `heading` (GPS or road direction) is used while standing still.
 */
export function VehicleMarker({ position, heading, path, duration = 1000, variant, type, color, track, zIndexOffset = 1000, children }: {
  position: [number, number]; heading?: number | null; path?: [number, number][]; duration?: number;
  variant: 'nav' | 'vehicle'; type: VehicleType; color: string; track?: TrackRef; zIndexOffset?: number; children?: ReactNode;
}) {
  const map = useMap();
  const ref = useRef<L.Marker>(null);
  const [initial] = useState(position);
  const state = useRef({ lat: position[0], lon: position[1], heading: heading ?? 0, shown: heading ?? 0, speed: 0, raf: 0 });
  const icon = vehicleIcon(variant, type, color);
  const pathRef = useRef(path);
  pathRef.current = path;
  const hintRef = useRef(heading);
  hintRef.current = heading;

  // Leaflet rounds marker positions to whole pixels; at city speeds that makes a vehicle step rather than glide.
  const place = (m: L.Marker, at: [number, number]) => {
    m.setLatLng(at);
    // latLngToLayerPoint rounds too, so project directly.
    const point = map.project(L.latLng(at[0], at[1]), map.getZoom()).subtract(map.getPixelOrigin());
    (m as unknown as { _setPos: (p: L.Point) => void })._setPos(point);
  };

  // Point the arrow at the heading. Markers sit inside the map, so on a turned map they turn with it.
  const paint = () => {
    const el = ref.current?.getElement()?.querySelector<HTMLElement>('.vm-rot');
    if (el) el.style.transform = `rotate(${state.current.shown.toFixed(1)}deg)`;
  };

  useEffect(() => {
    const s = state.current;
    const m = ref.current;
    if (!m) return;
    cancelAnimationFrame(s.raf);
    const from: [number, number] = [s.lat, s.lon];
    const to = position;
    const straight = metres(from, to);
    const publish = () => {
      if (track) track.current = { lat: s.lat, lon: s.lon, heading: s.shown, speed: s.speed, at: performance.now() };
    };
    if (straight < 0.3) {
      if (hintRef.current != null && s.speed < 0.5) s.heading = hintRef.current;
    }
    if (straight > 1500 || document.hidden) {
      s.lat = to[0]; s.lon = to[1];
      if (hintRef.current != null) s.heading = s.shown = hintRef.current;
      m.setLatLng(to); paint(); publish();
      return;
    }
    // The way there: along the road when both ends are on it and it doesn't double back, else straight.
    let route: [number, number][] = [from, to];
    const p = pathRef.current;
    if (p && p.length > 1) {
      const a = locate(p, from), b = locate(p, to, a.index);
      if (a.offMetres < 25 && b.offMetres < 25 && b.index >= a.index) {
        const along: [number, number][] = [a.point, ...p.slice(a.index + 1, b.index + 1), b.point];
        let len = 0;
        for (let i = 1; i < along.length; i++) len += metres(along[i - 1], along[i]);
        if (len < straight * 3 + 60) route = along;
      }
    }
    let total = 0;
    for (let i = 1; i < route.length; i++) total += metres(route[i - 1], route[i]);
    const speed = total / (duration / 1000);
    let last = performance.now();
    const start = last;
    const frame = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const k = Math.min(1, (t - start) / duration);
      const here = total > 0 ? pointAlong(route, total * k).point : to;
      if (total > 0.5) {
        const look = pointAlong(route, Math.min(total, total * k + 6)).point;
        if (metres(here, look) > 0.5) s.heading = bearing(here, look);
      } else if (hintRef.current != null) {
        s.heading = hintRef.current;
      }
      s.lat = here[0]; s.lon = here[1];
      s.speed += (speed - s.speed) * Math.min(1, dt * 3);
      // Turn like a car does: quickly, but never snapping.
      s.shown = (s.shown + angleDiff(s.shown, s.heading) * Math.min(1, dt * 6) + 360) % 360;
      place(m, here);
      paint();
      publish();
      if (k < 1 || Math.abs(angleDiff(s.shown, s.heading)) > 0.5) s.raf = requestAnimationFrame(frame);
      else s.speed = 0;
    };
    s.raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(s.raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position[0], position[1], duration]);

  // A heading-only change (GPS compass while waiting at a light).
  useEffect(() => {
    const s = state.current;
    if (heading == null || s.speed > 0.5) return;
    s.heading = heading;
    s.shown = heading;
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heading]);


  return (
    <Marker ref={ref} position={initial} icon={icon} zIndexOffset={zIndexOffset} keyboard={false}
            eventHandlers={{ add: () => paint() }}>
      {children}
    </Marker>
  );
}

export type CameraMode = 'follow' | 'overview' | 'free';

/** Zoom for the speed: close in town traffic, further out on a fast road so the next turn shows early. */
function zoomForSpeed(kmh: number, current: number) {
  const bands = [[0, 17], [32, 16], [62, 15]] as const;
  let z: number = bands[0][1];
  for (const [min, zoom] of bands) if (kmh >= min) z = zoom;
  // Hysteresis: only zoom out/in once clearly past the band edge.
  if (z !== current && bands.some(([, zoom]) => zoom === current)) {
    const edge = bands.find(([, zoom]) => zoom === Math.min(z, current))?.[0] ?? 0;
    if (Math.abs(kmh - edge) < 5) return current;
  }
  return z;
}

/**
 * The navigation camera. 'follow': keeps the vehicle low on screen with the road ahead above it, turns the map
 * so the direction of travel points up, and zooms by speed, all eased so the view glides. 'overview': north up,
 * the whole route framed. 'free': hands off (the user is looking around). Any drag, pinch or wheel on the map
 * switches to 'free' through `onUserMove`.
 */
export function NavCamera({ track, mode, headingUp = true, overview, overviewKey, onUserMove }: {
  track: TrackRef; mode: CameraMode; headingUp?: boolean;
  overview: GeoPoint[]; overviewKey: string; onUserMove: () => void;
}) {
  const map = useMap();
  const userMove = useRef(onUserMove);
  userMove.current = onUserMove;

  // A person touching the map takes over the camera.
  useEffect(() => {
    const el = map.getContainer();
    const take = (e: Event) => {
      const target = e.target as HTMLElement;
      if (target.closest('.leaflet-control')) return;
      userMove.current();
    };
    el.addEventListener('pointerdown', take);
    el.addEventListener('wheel', take, { passive: true });
    return () => { el.removeEventListener('pointerdown', take); el.removeEventListener('wheel', take); };
  }, [map]);

  // Overview: north up, the vehicle and its route in view.
  const overviewRef = useRef(overview);
  overviewRef.current = overview;
  useEffect(() => {
    if (mode !== 'overview') return;
    const pts = overviewRef.current;
    setBearing(map, 0);
    if (pts.length === 1) map.setView([pts[0].lat, pts[0].lon], Math.max(map.getZoom(), 16), { animate: true });
    else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lon])), { ...visiblePadding(map, 60), maxZoom: 17, animate: true });
  }, [mode, overviewKey, map]);

  // Follow.
  useEffect(() => {
    if (mode !== 'follow') return;
    const z0 = zoomForSpeed(((track.current?.speed ?? 0) * 3.6), 17);
    const v = track.current;
    if (v) {
      const p = map.latLngToContainerPoint([v.lat, v.lon]).subtract(map.getSize().divideBy(2));
      const seen = visibleSize(map).divideBy(2);
      if (map.getZoom() < 15 || Math.hypot(p.x, p.y) > Math.min(seen.x, seen.y)) map.setView([v.lat, v.lon], z0, { animate: false });
    }
    let raf = 0;
    let last = performance.now();
    let lastZoomAt = 0;
    let kmh = 0;
    let lastEnd = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const v = track.current;
      const m = map as L.Map & { _animatingZoom?: boolean; _panAnim?: { _inProgress?: boolean } };
      if (!v || m._animatingZoom) return;
      // Turn the map so the road ahead points up.
      if (headingUp && canRotate(map)) {
        const b = getBearing(map);
        const d = angleDiff(b, v.heading);
        if (Math.abs(d) > 0.2) setBearing(map, b + d * Math.min(1, dt * 2.2));
      }
      // Glide so the vehicle sits in the lower third, with the road ahead filling the screen.
      const want = screenOffsetToContainer(map, 0, headingUp && canRotate(map) ? visibleSize(map).y * 0.2 : 0);
      const at = map.latLngToContainerPoint([v.lat, v.lon]);
      const k = Math.min(1, dt * 4);
      const step = L.point((at.x - want.x) * k, (at.y - want.y) * k);
      if (Math.abs(step.x) > 0.02 || Math.abs(step.y) > 0.02) {
        // Sub-pixel pan (what Leaflet's own pan animation does); tiles and layers refresh a few times a second.
        const raw = map as unknown as { _rawPanBy: (p: L.Point) => void };
        raw._rawPanBy(step);
        map.fire('move');
        if (t - lastEnd > 250) { lastEnd = t; map.fire('moveend'); }
      }
      // Zoom by speed, at most every few seconds, around the vehicle so it stays put.
      kmh += (v.speed * 3.6 - kmh) * Math.min(1, dt * 0.8);
      const z = zoomForSpeed(kmh, map.getZoom());
      if (z !== map.getZoom() && t - lastZoomAt > 3000) {
        lastZoomAt = t;
        map.setZoomAround(at, z, { animate: true });
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [mode, headingUp, map, track]);

  return null;
}

/** Arrow glyphs for manoeuvres (24x24, drawn in currentColor). */
const MANEUVER_PATHS: Record<string, string> = {
  straight: 'M12 3v18M6 9l6-6 6 6',
  'turn-left': 'M17 21v-8a3 3 0 0 0-3-3H5M9 6l-4 4 4 4',
  'turn-right': 'M7 21v-8a3 3 0 0 1 3-3h9M15 6l4 4-4 4',
  'slight-left': 'M15 21v-7l-6-7M8 4H6.5v6',
  'slight-right': 'M9 21v-7l6-7M16 4h1.5v6',
  'sharp-left': 'M16 3v9l-9 7M7 13v6h6',
  'sharp-right': 'M8 3v9l9 7M17 13v6h-6',
  uturn: 'M8 21V9a5 5 0 0 1 10 0v3M14 9l4 4 4-4',
  'roundabout-left': 'M12 21v-6M12 15a4 4 0 1 1 0-8 4 4 0 0 1 0 8M8 11H3M5 9l-2 2 2 2',
  'roundabout-right': 'M12 21v-6M12 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8M16 11h5M19 9l2 2-2 2',
  arrive: 'M12 21s-6-5.4-6-10a6 6 0 0 1 12 0c0 4.6-6 10-6 10zM12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
};

function maneuverPath(kind: string): string {
  if (MANEUVER_PATHS[kind]) return MANEUVER_PATHS[kind];
  const dir = kind.endsWith('left') ? 'left' : kind.endsWith('right') ? 'right' : '';
  if (kind.startsWith('roundabout') || kind.startsWith('rotary')) return MANEUVER_PATHS[dir === 'left' ? 'roundabout-left' : 'roundabout-right'];
  if (kind.startsWith('merge') || kind.startsWith('ramp') || kind.startsWith('fork') || kind.startsWith('keep')) {
    return MANEUVER_PATHS[dir ? `slight-${dir}` : 'straight'];
  }
  return MANEUVER_PATHS[dir ? `turn-${dir}` : 'straight'];
}

export function ManeuverIcon({ kind, size = 32 }: { kind: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2.4}
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={maneuverPath(kind)} />
    </svg>
  );
}

/** Distances the way a navigator says them: 350 m, 1.2 km; rounded more the further away. */
export function fmtDistance(m: number): string {
  if (m < 50) return `${Math.max(0, Math.round(m / 5) * 5)} m`;
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

/** The green next-turn banner across the top of the driver's map. */
export function NextTurnBanner({ next, then, fallback, minutes, km }: {
  next?: { step: RouteStep; inMetres: number }; then?: RouteStep; fallback: string; minutes?: number; km?: number;
}) {
  const eta = minutes !== undefined
    ? new Date(Date.now() + minutes * 60_000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : undefined;
  return (
    <div className="nav-banner" role="status" aria-live="polite">
      <div className="nav-main">
        <span className="nav-arrow"><ManeuverIcon kind={next?.step.maneuver ?? 'straight'} size={34} /></span>
        <div className="nav-text">
          {next ? (
            <>
              <b className="nav-dist">{fmtDistance(next.inMetres)}</b>
              <span className="nav-instr">{next.step.instruction}</span>
            </>
          ) : <span className="nav-instr">{fallback}</span>}
        </div>
      </div>
      <div className="nav-sub">
        {then && <span className="nav-then">Then <ManeuverIcon kind={then.maneuver} size={16} /></span>}
        {minutes !== undefined && <span><b>{minutes} min</b>{km !== undefined && ` · ${km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`}`}{eta && ` · arrive ${eta}`}</span>}
      </div>
    </div>
  );
}

/**
 * For the rider: keeps the driver and the next stop framed (north up) as the car approaches, zooming in as the
 * gap closes. Pauses for a while after the rider moves the map themselves.
 */
export function FollowFrame({ points, enabled = true }: { points: ([number, number] | null | undefined)[]; enabled?: boolean }) {
  const map = useMap();
  const touched = useRef(0);
  const lastFit = useRef(0);
  useEffect(() => {
    const el = map.getContainer();
    const take = () => { touched.current = Date.now(); };
    el.addEventListener('pointerdown', take);
    el.addEventListener('wheel', take, { passive: true });
    return () => { el.removeEventListener('pointerdown', take); el.removeEventListener('wheel', take); };
  }, [map]);
  const pts = points.filter((p): p is [number, number] => !!p);
  const sig = pts.map((p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`).join('|');
  useEffect(() => {
    if (!enabled || pts.length === 0 || Date.now() - touched.current < 20_000 || Date.now() - lastFit.current < 2500) return;
    const bounds = L.latLngBounds(pts);
    const view = map.getBounds().pad(-0.12);
    const want = map.getBoundsZoom(bounds, false, L.point(140, 140));
    const outside = !pts.every((p) => view.contains(p));
    const tooFar = Math.min(17, want) - map.getZoom() >= 1;
    if (!outside && !tooFar) return;
    lastFit.current = Date.now();
    if (pts.length === 1) map.panTo(pts[0], { animate: true, duration: 0.8 });
    else map.flyToBounds(bounds, { padding: [70, 70], maxZoom: 17, duration: 1.1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, enabled, map]);
  return null;
}
