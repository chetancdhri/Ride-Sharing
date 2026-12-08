import L from 'leaflet';
import type { DriverStatus, VehicleType } from './api';
import { STATUS } from './colors';

// Small white glyphs (24x24) drawn inside the round map marker.
const GLYPHS: Record<VehicleType, string> = {
  // Material "directions_car" (Apache 2.0)
  CAB: '<path fill="#fff" d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/>',
  SEDAN: '<path fill="#fff" d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/>',
  AUTO: '<path fill="#fff" d="M5 5h10.5c2.6 0 4.6 1.8 5 4.3L21 15v2h-1.6a2.8 2.8 0 0 0-5.3 0H9.9a2.8 2.8 0 0 0-5.3 0H3v-6.2C3 8 3.6 5 5 5zm2 2v4h5V7H7zm7 0v4h5l-.4-1.7C18.3 8 17.2 7 15.6 7H14z"/><circle cx="7.2" cy="18" r="2" fill="#fff"/><circle cx="16.8" cy="18" r="2" fill="#fff"/>',
  BIKE: '<g fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="16" r="3.5"/><circle cx="18.5" cy="16" r="3.5"/><path d="M5.5 16 9.5 10h6l3 6M14 6h3l-1.5 4"/></g><path fill="#fff" d="M8.5 9.5h6.5l-1 3H10z"/>',
};

/** The white vehicle glyph (SVG content for a 24x24 viewBox). */
export const driverGlyph = (type: VehicleType) => GLYPHS[type];

export function driverColor(status: DriverStatus, stale = false) {
  if (stale || status === 'OFFLINE') return STATUS.neutral;
  return status === 'AVAILABLE' ? STATUS.good : STATUS.serious;
}

const cache = new Map<string, L.DivIcon>();

/** Round vehicle marker: status fill, white ring (surface gap), white vehicle glyph. */
export function driverIcon(type: VehicleType, color: string, highlight = false): L.DivIcon {
  const key = `${type}|${color}|${highlight}`;
  let icon = cache.get(key);
  if (!icon) {
    const size = highlight ? 40 : 26;
    icon = L.divIcon({
      className: 'veh-icon',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      tooltipAnchor: [size / 2, 0],
      html: `<div class="veh${highlight ? ' veh-hl' : ''}" style="background:${color};width:${size}px;height:${size}px">
        <svg viewBox="0 0 24 24" width="${size * 0.6}" height="${size * 0.6}">${GLYPHS[type]}</svg></div>`,
    });
    cache.set(key, icon);
  }
  return icon;
}

/** Pickup = green circle, drop = red square, the convention Indian riders know. */
export function stopIcon(kind: 'pickup' | 'drop'): L.DivIcon {
  const key = `stop-${kind}`;
  let icon = cache.get(key);
  if (!icon) {
    icon = L.divIcon({
      className: 'stop-icon',
      iconSize: [22, 22],
      iconAnchor: [11, 11],
      tooltipAnchor: [11, 0],
      html: `<div class="stop stop-${kind}"><span></span></div>`,
    });
    cache.set(key, icon);
  }
  return icon;
}
