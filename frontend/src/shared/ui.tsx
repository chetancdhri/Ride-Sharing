import type { ReactNode } from 'react';
import type { DriverStatus, TripStatus } from './api';
import { STATUS } from './colors';
import { driverColor } from './icons';

const TRIP_STATUS: Record<TripStatus, { label: string; color: string; glyph: string }> = {
  REQUESTED: { label: 'Finding driver', color: STATUS.info, glyph: '◌' },
  DRIVER_ASSIGNED: { label: 'Driver on the way', color: STATUS.info, glyph: '➜' },
  IN_PROGRESS: { label: 'On ride', color: STATUS.info, glyph: '▶' },
  COMPLETED: { label: 'Completed', color: STATUS.good, glyph: '✓' },
  CANCELLED: { label: 'Cancelled', color: STATUS.neutral, glyph: '–' },
  NO_DRIVER_FOUND: { label: 'No driver found', color: STATUS.critical, glyph: '✕' },
};

/** Colour never carries meaning alone: every pill has a glyph and a text label. */
export function TripStatusPill({ status }: { status: TripStatus }) {
  const s = TRIP_STATUS[status];
  return (
    <span className="pill">
      <span className="pill-dot" style={{ background: s.color }}>{s.glyph}</span>
      {s.label}
    </span>
  );
}

export function DriverStatusPill({ status, stale }: { status: DriverStatus; stale?: boolean }) {
  const label = stale ? 'No signal' : status === 'AVAILABLE' ? 'On duty · free' : status === 'BUSY' ? 'On a ride' : 'Off duty';
  const glyph = stale ? '?' : status === 'AVAILABLE' ? '●' : status === 'BUSY' ? '◆' : '○';
  return (
    <span className="pill">
      <span className="pill-dot" style={{ background: driverColor(status, stale) }}>{glyph}</span>
      {label}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value}
                className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { color: string; label: string; glyph?: string }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          <span className="pill-dot" style={{ background: i.color }}>{i.glyph ?? ''}</span>{i.label}
        </span>
      ))}
    </div>
  );
}
