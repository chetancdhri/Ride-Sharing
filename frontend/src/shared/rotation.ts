import L from 'leaflet';

// Map rotation for heading-up navigation, without a plugin. The Leaflet map is a square as wide as the visible
// frame's diagonal, centred on the frame and turned with a CSS transform, so the frame is always covered whatever
// the angle. Leaflet itself keeps working in north-up coordinates; only what the eye sees turns. The controls
// (zoom, map style, attribution) are moved out of the turning square into the frame, so they stay upright and in
// their corners. A touch on a turned map snaps it north-up first, so drags and taps go where the finger goes.

interface RotationState { bearing: number; rotor: HTMLElement; frame: HTMLElement }
type RotatableMap = L.Map & { _safarRotation?: RotationState };

/** The map's rotation in degrees (0 = north up; 90 = east up, i.e. the map turned 90° anticlockwise). */
export function getBearing(map: L.Map): number {
  return (map as RotatableMap)._safarRotation?.bearing ?? 0;
}

/** Whether this map can turn (it was created with `rotatable`). */
export const canRotate = (map: L.Map) => !!(map as RotatableMap)._safarRotation;

/**
 * Turn the map. `bearing` is the compass direction that should point up the screen (a vehicle heading 90° east
 * sets 90 to drive "up"). Fires the map's 'rotate' event so markers can keep their arrows true.
 */
export function setBearing(map: L.Map, bearing: number) {
  const r = (map as RotatableMap)._safarRotation;
  if (!r) return;
  r.bearing = ((bearing % 360) + 360) % 360;
  r.rotor.style.transform = r.bearing ? `rotate(${(-r.bearing).toFixed(2)}deg)` : '';
  map.fire('rotate');
}

/** The part of the map a person actually sees (the frame), in pixels. */
export function visibleSize(map: L.Map): L.Point {
  const r = (map as RotatableMap)._safarRotation;
  return r ? L.point(r.frame.clientWidth, r.frame.clientHeight) : map.getSize();
}

/**
 * Padding that makes fitBounds frame what is visible rather than the whole (larger) turning square.
 * Use with bearing 0.
 */
export function visiblePadding(map: L.Map, pad: number): { paddingTopLeft: L.Point; paddingBottomRight: L.Point } {
  const size = map.getSize(), seen = visibleSize(map);
  const p = L.point((size.x - seen.x) / 2 + pad, (size.y - seen.y) / 2 + pad);
  return { paddingTopLeft: p, paddingBottomRight: p };
}

/**
 * A point given relative to the centre of the visible frame, in screen pixels (x right, y down), as a Leaflet
 * container point of the (turned) map.
 */
export function screenOffsetToContainer(map: L.Map, dx: number, dy: number): L.Point {
  const b = getBearing(map) * Math.PI / 180;
  // The square is turned by -bearing on screen; undo that to get the map's own axes.
  const x = dx * Math.cos(b) - dy * Math.sin(b);
  const y = dx * Math.sin(b) + dy * Math.cos(b);
  return map.getSize().divideBy(2).add(L.point(x, y));
}

/** Wire a map to its turning square and frame (MapBase does this for `rotatable` maps). */
export function attachRotation(map: L.Map, rotor: HTMLElement, frame: HTMLElement): () => void {
  (map as RotatableMap)._safarRotation = { bearing: 0, rotor, frame };
  // Controls out of the turning square, with the classes Leaflet's control styles hang off.
  const controls = (map as unknown as { _controlContainer: HTMLElement })._controlContainer;
  frame.appendChild(controls);
  const container = map.getContainer();
  const borrowed = ['leaflet-container', ...[...container.classList].filter((c) => /^leaflet-(touch|retina|fade-anim)/.test(c))];
  frame.classList.add(...borrowed);
  // A finger on a turned map: north up first, so the drag or tap lands where it should.
  const northUp = (e: Event) => {
    if ((e.target as HTMLElement).closest('.leaflet-control')) return;
    if (getBearing(map)) setBearing(map, 0);
  };
  frame.addEventListener('pointerdown', northUp, true);
  frame.addEventListener('wheel', northUp, { capture: true, passive: true });
  return () => {
    frame.removeEventListener('pointerdown', northUp, true);
    frame.removeEventListener('wheel', northUp, true);
    frame.classList.remove(...borrowed);
    delete (map as RotatableMap)._safarRotation;
  };
}
