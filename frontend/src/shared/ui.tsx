import type { ReactNode } from 'react';
import type { DriverStatus, TripStatus } from './api';
import { Icon, type IconName } from './Icon';

type Tone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';

export function Badge({ tone = 'neutral', icon, children, title }: {
  tone?: Tone; icon?: IconName; children: ReactNode; title?: string;
}) {
  return <span className={`badge badge-${tone}`} title={title}>{icon && <Icon name={icon} size={13} />}{children}</span>;
}

const TRIP_STATUS: Record<TripStatus, { label: string; tone: Tone; icon: IconName }> = {
  REQUESTED: { label: 'Finding driver', tone: 'info', icon: 'search' },
  DRIVER_ASSIGNED: { label: 'Driver on the way', tone: 'info', icon: 'navigation' },
  IN_PROGRESS: { label: 'On ride', tone: 'info', icon: 'route' },
  COMPLETED: { label: 'Completed', tone: 'good', icon: 'check' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', icon: 'minusCircle' },
  NO_DRIVER_FOUND: { label: 'No driver found', tone: 'bad', icon: 'x' },
};

/** Colour never carries meaning alone: every badge has an icon and a text label. */
export function TripStatusPill({ status }: { status: TripStatus }) {
  const s = TRIP_STATUS[status];
  return <Badge tone={s.tone} icon={s.icon}>{s.label}</Badge>;
}

export function DriverStatusPill({ status, stale }: { status: DriverStatus; stale?: boolean }) {
  if (stale) return <Badge tone="neutral" icon="help">No signal</Badge>;
  if (status === 'AVAILABLE') return <Badge tone="good" icon="checkCircle">Available</Badge>;
  if (status === 'BUSY') return <Badge tone="warn" icon="route">On a ride</Badge>;
  return <Badge tone="neutral" icon="power">Off duty</Badge>;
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

export function Legend({ items }: { items: { color: string; label: string; square?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          <span className="pill-dot" style={{ background: i.color, borderRadius: i.square ? 2 : undefined }} />{i.label}
        </span>
      ))}
    </div>
  );
}
