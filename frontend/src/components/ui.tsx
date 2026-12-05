import type { ReactNode } from 'react';
import type { DriverStatus, TripStatus } from '../api';
import { STATUS } from './colors';
import { driverColor } from './icons';

const TRIP_STATUS: Record<TripStatus, { label: string; color: string; glyph: string }> = {
  REQUESTED: { label: 'Finding driver', color: STATUS.info, glyph: '◌' },
  DRIVER_ASSIGNED: { label: 'Driver on the way', color: STATUS.info, glyph: '➜' },
  IN_PROGRESS: { label: 'On trip', color: STATUS.info, glyph: '▶' },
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
  const label = stale ? 'No signal' : status === 'AVAILABLE' ? 'Available' : status === 'BUSY' ? 'On a trip' : 'Offline';
  const glyph = stale ? '?' : status === 'AVAILABLE' ? '●' : status === 'BUSY' ? '◆' : '○';
  return (
    <span className="pill">
      <span className="pill-dot" style={{ background: driverColor(status, stale) }}>{glyph}</span>
      {label}
    </span>
  );
}

export function SurgeBadge({ multiplier }: { multiplier: number }) {
  if (multiplier <= 1.0) return <span className="surge surge-none">Normal pricing</span>;
  return <span className="surge" title="Demand is higher than available drivers in this area">⚡ {multiplier.toFixed(1)}× surge</span>;
}

export function Card({ title, actions, children, className }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || actions) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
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

const STEPS: { status: TripStatus; label: string }[] = [
  { status: 'REQUESTED', label: 'Requested' },
  { status: 'DRIVER_ASSIGNED', label: 'Driver assigned' },
  { status: 'IN_PROGRESS', label: 'On trip' },
  { status: 'COMPLETED', label: 'Arrived' },
];

export function TripTimeline({ status }: { status: TripStatus }) {
  const failed = status === 'CANCELLED' || status === 'NO_DRIVER_FOUND';
  const reached = failed ? 0 : STEPS.findIndex((s) => s.status === status);
  return (
    <ol className="timeline">
      {STEPS.map((s, i) => (
        <li key={s.status} className={i < reached ? 'done' : i === reached && !failed ? 'current' : ''}>
          <span className="tl-dot" />{s.label}
        </li>
      ))}
    </ol>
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
