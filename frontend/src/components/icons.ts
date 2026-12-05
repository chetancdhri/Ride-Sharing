import L from 'leaflet';
import type { DriverStatus, VehicleType } from '../api';
import { STATUS } from './colors';

// Material icons (Apache 2.0): directions_car, directions_bike
const CAR = 'M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z';
const BIKE = 'M15.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM5 12c-2.8 0-5 2.2-5 5s2.2 5 5 5 5-2.2 5-5-2.2-5-5-5zm0 8.5c-1.9 0-3.5-1.6-3.5-3.5s1.6-3.5 3.5-3.5 3.5 1.6 3.5 3.5-1.6 3.5-3.5 3.5zm5.8-10l2.4-2.4.8.8c1.3 1.3 3 2.1 5.1 2.1V9c-1.5 0-2.7-.6-3.6-1.5l-1.9-1.9c-.5-.4-1-.6-1.6-.6s-1.1.2-1.4.6L7.8 8.4c-.4.4-.6.9-.6 1.4 0 .6.2 1.1.6 1.4L11 14v5h2v-6.2l-2.2-2.3zM19 12c-2.8 0-5 2.2-5 5s2.2 5 5 5 5-2.2 5-5-2.2-5-5-5zm0 8.5c-1.9 0-3.5-1.6-3.5-3.5s1.6-3.5 3.5-3.5 3.5 1.6 3.5 3.5-1.6 3.5-3.5 3.5z';

export function vehiclePath(type: VehicleType) {
  return type === 'BIKE' ? BIKE : CAR;
}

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
    const size = highlight ? 38 : 26;
    icon = L.divIcon({
      className: 'veh-icon',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      tooltipAnchor: [size / 2, 0],
      html: `<div class="veh${highlight ? ' veh-hl' : ''}" style="background:${color};width:${size}px;height:${size}px">
        <svg viewBox="0 0 24 24" width="${size * 0.58}" height="${size * 0.58}"><path fill="#fff" d="${vehiclePath(type)}"/></svg></div>`,
    });
    cache.set(key, icon);
  }
  return icon;
}

/** Labelled pin for pickup (A) and dropoff (B). */
export function pinIcon(label: 'A' | 'B'): L.DivIcon {
  const key = `pin-${label}`;
  let icon = cache.get(key);
  if (!icon) {
    icon = L.divIcon({
      className: 'pin-icon',
      iconSize: [30, 40],
      iconAnchor: [15, 38],
      tooltipAnchor: [15, -24],
      html: `<div class="pin pin-${label}"><span>${label}</span></div>`,
    });
    cache.set(key, icon);
  }
  return icon;
}
