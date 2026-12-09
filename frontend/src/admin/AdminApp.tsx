import { useEffect, useRef, useState } from 'react';
import { saveSession, useSession } from '../shared/auth';
import { Polyline, Rectangle, Tooltip } from 'react-leaflet';
import { api, auth, logOut, type AuditEntry, type BreakerState, type DriverView, type GeoPoint, type ServiceName, type Trip, type TripStatus, type VehicleType } from '../shared/api';
import { FlyTo, MapBase } from '../shared/MapBase';
import { driverColor, driverIcon } from '../shared/icons';
import { STATUS, SURGE_MAX, SURGE_RAMP, surgeColor } from '../shared/colors';
import { Badge, DriverStatusPill, Legend, Segmented, TripStatusPill } from '../shared/ui';
import { Icon, Logo, type IconName } from '../shared/Icon';
import { INDIA_CENTER, INDIA_ZOOM, fmtDate, fmtMoney, fmtTime, geohashBounds, placeName } from '../shared/geo';
import { usePoll } from '../shared/hooks';
import { MovingMarker, useRoute } from '../shared/route';
import { NumberPlate, VEHICLES, vehicle } from '../shared/vehicles';
import { DEMO, appUrl } from '../shared/demoMode';

const SERVICES: { name: ServiceName; label: string; breaker?: string; role: string }[] = [
  { name: 'trip', label: 'trip-service', breaker: 'pricing', role: 'Rides API · REST to pricing' },
  { name: 'matching', label: 'matching-service', breaker: 'location', role: 'Dispatch · gRPC to location' },
  { name: 'location', label: 'location-service', role: 'Redis GEO index · gRPC server' },
  { name: 'pricing', label: 'pricing-service', breaker: 'routing', role: 'Fares in ₹ · peak pricing · road routes (OSRM)' },
];

export default function AdminApp() {
  const session = useSession();
  return session?.roles.includes('ADMIN') ? <Console /> : <AdminLogin />;
}

function AdminLogin() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      saveSession(await auth.admin(password));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="a-login-page">
      <form className="card a-login" onSubmit={submit}>
        <div className="a-login-brand"><Logo size={36} /><div><b>Safar</b><span>Operations console</span></div></div>
        <div>
          <h1>Sign in</h1>
          <p className="muted small">{DEMO ? <>Demo password: <b>demo</b></>
            : './run.sh prints the admin password when it starts (also saved in ~/.safar/secrets).'}</p>
        </div>
        <label className="field">Admin password
          <input type="password" autoFocus autoComplete="current-password" value={password}
                 onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}

type Page = 'overview' | 'rides' | 'partners' | 'services' | 'audit';
const PAGES: Page[] = ['overview', 'rides', 'partners', 'services', 'audit'];
type Health = Record<ServiceName, { status: string; breaker?: BreakerState }>;

/** Current page from the address (#rides …), so a refresh or a shared link opens the same page. */
function usePage(): [Page, (p: Page) => void] {
  const read = () => (PAGES.find((p) => `#${p}` === window.location.hash) ?? 'overview');
  const [page, setPage] = useState<Page>(read);
  useEffect(() => {
    const on = () => setPage(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [page, (p) => { window.location.hash = p; setPage(p); window.scrollTo(0, 0); }];
}

function Console() {
  const [page, setPage] = usePage();
  const [type, setType] = useState<VehicleType>('AUTO');
  const { data: cities } = usePoll(() => api.cities(), 600_000);
  const [view, setView] = useState('All India');

  const { data: drivers } = usePoll(() => api.drivers(), 2000);
  const { data: suspended } = usePoll(() => api.suspendedDrivers(), 3000);
  const { data: zones } = usePoll(() => api.surgeZones(), 3000);
  const { data: trips } = usePoll(() => api.trips({ limit: 200 }), 2000);
  const { data: health } = usePoll(async () => {
    const entries = await Promise.all(SERVICES.map(async (s) => {
      const status = await api.health(s.name);
      let breaker: BreakerState | undefined;
      if (s.breaker && status !== 'DOWN') {
        breaker = await api.breakers(s.name).then((b) => b.circuitBreakers[s.breaker!]).catch(() => undefined);
      }
      return [s.name, { status, breaker }] as const;
    }));
    return Object.fromEntries(entries) as Health;
  }, 2000);

  const live = drivers?.filter((d) => !d.stale && d.status !== 'OFFLINE') ?? [];
  const liveOfType = live.filter((d) => d.vehicleType === type);
  const active = trips?.filter((t) => ['REQUESTED', 'DRIVER_ASSIGNED', 'IN_PROGRESS'].includes(t.status)) ?? [];
  const completed = trips?.filter((t) => t.status === 'COMPLETED') ?? [];
  const gmv = completed.reduce((s, t) => s + t.fare.totalFare, 0);
  const unmatched = trips?.filter((t) => t.status === 'NO_DRIVER_FOUND').length ?? 0;
  const typeZones = zones?.filter((z) => z.vehicleType === type) ?? [];
  const peak = typeZones.reduce((m, z) => Math.max(m, z.surgeMultiplier), 1);
  const servicesDown = SERVICES.filter((x) => health?.[x.name] && health[x.name].status !== 'UP').length;

  const NAV: { id: Page; label: string; icon: IconName; count?: number; bad?: boolean }[] = [
    { id: 'overview', label: 'Overview', icon: 'grid' },
    { id: 'rides', label: 'Rides', icon: 'list', count: active.length },
    { id: 'partners', label: 'Partners', icon: 'users', count: drivers?.length },
    { id: 'services', label: 'Services', icon: 'server', count: servicesDown || undefined, bad: true },
    { id: 'audit', label: 'Audit log', icon: 'shield' },
  ];

  return (
    <div className="a-app">
      <aside className="a-nav">
        <div className="a-nav-brand"><Logo size={30} /><div><b>Safar</b><span>Operations</span></div></div>
        <nav>
          {NAV.map((n) => (
            <a key={n.id} href={`#${n.id}`} className={page === n.id ? 'on' : ''} aria-current={page === n.id ? 'page' : undefined}
               onClick={(e) => { e.preventDefault(); setPage(n.id); }}>
              <Icon name={n.icon} size={17} /><span>{n.label}</span>
              {n.count !== undefined && <em className={n.bad ? 'bad' : ''}>{n.count}</em>}
            </a>
          ))}
        </nav>
        <div className="a-nav-group">Apps</div>
        <nav>
          <a href={appUrl()} target="_blank" rel="noreferrer"><Icon name="user" size={17} /><span>Traveller app</span><Icon name="external" size={14} className="a-ext" /></a>
          <a href={appUrl('driver/')} target="_blank" rel="noreferrer"><Icon name="car" size={17} /><span>Partner app</span><Icon name="external" size={14} className="a-ext" /></a>
        </nav>
        <div className="a-nav-foot">
          <a href="#" onClick={(e) => { e.preventDefault(); void logOut(); }}><Icon name="logout" size={17} /><span>Sign out</span></a>
        </div>
      </aside>

      <main className="a-main">
        {page === 'overview' && <>
          <header className="a-head">
            <div>
              <h1>Operations overview</h1>
              <p className="muted">Live view of rides, partners and pricing across India. Updates every few seconds.</p>
            </div>
            <div className="a-head-controls">
              <label className="a-control"><Icon name="pin" size={16} />
                <select value={view} onChange={(e) => setView(e.target.value)} aria-label="Region">
                  <option>All India</option>
                  {cities?.map((c) => <option key={c.name} value={c.name}>{c.name} ({live.filter((d) => haversine(d, c) < 30).length})</option>)}
                </select>
              </label>
              <Segmented value={type} onChange={setType} options={VEHICLES.map((v) => ({ value: v.type, label: v.name }))} />
            </div>
          </header>

          <div className="a-tiles">
            <Tile icon="users" label="Partners online" value={live.length}
                  sub={VEHICLES.map((v) => `${live.filter((d) => d.vehicleType === v.type).length} ${v.name}`).join(' · ')} />
            <Tile icon="route" label="Rides in progress" value={active.length} sub={`${unmatched} requests went unmatched`} />
            <Tile icon="checkCircle" label="Completed rides" value={completed.length} sub={`${fmtMoney(gmv)} gross fares`} />
            <Tile icon="trend" label={`Peak pricing · ${vehicle(type).name}`} value={`${peak.toFixed(1)}×`}
                  sub={`${typeZones.filter((z) => z.surgeMultiplier > 1).length} of ${typeZones.length} active zones in peak`} />
          </div>

          <div className="a-grid">
            <section className="card a-mapcard">
              <div className="a-card-head">
                <h2>Live map</h2>
                <span className="muted small">{view} · {vehicle(type).name} · {liveOfType.length} online</span>
              </div>
              <div className="a-map">
                <MapBase>
                  <FlyTo target={view === 'All India' ? INDIA_CENTER : cities?.find((c) => c.name === view)}
                         zoom={view === 'All India' ? INDIA_ZOOM : 12} />
                  {typeZones.map((z) => (
                    <Rectangle key={z.zone} bounds={geohashBounds(z.geohash)}
                               pathOptions={{ color: surgeColor(z.surgeMultiplier), weight: 1, fillColor: surgeColor(z.surgeMultiplier), fillOpacity: z.surgeMultiplier > 1 ? 0.45 : 0.15 }}>
                      <Tooltip sticky>
                        <strong>Zone {z.geohash}</strong> · {z.surgeMultiplier.toFixed(1)}× peak<br />
                        {z.demand} requests (5 min) · {z.supply} free partners (2 min)
                      </Tooltip>
                      {z.surgeMultiplier > 1 && <Tooltip permanent direction="center" className="zone-label">{z.surgeMultiplier.toFixed(1)}×</Tooltip>}
                    </Rectangle>
                  ))}
                  {active.filter((t) => t.vehicleType === type && t.status !== 'REQUESTED').map((t) => (
                    <TripRoute key={t.id} from={t.pickup} to={t.dropoff} />
                  ))}
                  {liveOfType.map((d) => (
                    <MovingMarker key={d.driverId} position={[d.latitude, d.longitude]} duration={1900}
                                  icon={driverIcon(d.vehicleType, driverColor(d.status, d.stale))}>
                      <Tooltip>{d.name ?? d.driverId} · {d.vehicleNumber ?? ''} · {d.status === 'BUSY' ? 'on a ride' : 'free'} · rated {d.rating.toFixed(1)}</Tooltip>
                    </MovingMarker>
                  ))}
                </MapBase>
                <div className="a-legend">
                  <Legend items={[{ color: STATUS.good, label: 'Free' }, { color: STATUS.serious, label: 'On a ride' }]} />
                  <div className="a-ramp">
                    <span className="small">Peak</span>
                    <span className="a-ramp-bar" style={{ background: `linear-gradient(90deg, ${SURGE_RAMP.join(',')})` }} />
                    <span className="small">1.0× to {SURGE_MAX.toFixed(1)}×</span>
                  </div>
                </div>
              </div>
            </section>

            <div className="a-side-col">
              <section className="card">
                <div className="a-card-head"><h2>Needs attention</h2></div>
                <Attention trips={trips ?? []} health={health} onOpen={() => setPage('rides')} onServices={() => setPage('services')} />
              </section>
              <section className="card a-side">
                <div className="a-card-head"><h2>Pricing zones</h2><span className="muted small">{vehicle(type).name}</span></div>
                {!typeZones.length ? <p className="a-empty">No activity yet.</p> : (
                  <table className="a-table">
                    <thead><tr><th>Zone</th><th className="num">Requests</th><th className="num">Free</th><th className="num">Multiplier</th></tr></thead>
                    <tbody>
                      {typeZones.slice(0, 8).map((z) => (
                        <tr key={z.zone}>
                          <td><span className="a-swatch" style={{ background: surgeColor(z.surgeMultiplier) }} /><span className="mono">{z.geohash}</span></td>
                          <td className="num">{z.demand}</td><td className="num">{z.supply}</td>
                          <td className="num"><strong>{z.surgeMultiplier.toFixed(1)}×</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
          </div>

          <section className="card">
            <div className="a-card-head"><h2>Last 7 days</h2><span className="muted small">Completed rides and gross fares per day</span></div>
            <DailyChart trips={trips ?? []} />
          </section>
        </>}

        {page === 'rides' && <RidesPage trips={trips ?? []} drivers={drivers ?? []} />}
        {page === 'partners' && <PartnersPage drivers={drivers ?? []} trips={trips ?? []} suspended={suspended ?? []} />}
        {page === 'services' && <ServicesPage health={health} />}
        {page === 'audit' && <AuditPage />}
      </main>
    </div>
  );
}

const ACTIVE: TripStatus[] = ['REQUESTED', 'DRIVER_ASSIGNED', 'IN_PROGRESS'];

/** Rides waiting too long and services in trouble, so support sees them first. */
function Attention({ trips, health, onOpen, onServices }: {
  trips: Trip[]; health?: Health; onOpen: () => void; onServices: () => void;
}) {
  const now = Date.now();
  const stuck = trips.filter((t) => ACTIVE.includes(t.status) && now - new Date(t.updatedAt).getTime() > 10 * 60_000);
  const searching = trips.filter((t) => t.status === 'REQUESTED');
  const down = SERVICES.filter((s) => health?.[s.name] && health[s.name].status !== 'UP');
  const open = SERVICES.filter((s) => health?.[s.name]?.breaker && health[s.name].breaker!.state !== 'CLOSED');
  const items: { tone: 'bad' | 'warn'; text: string; go: () => void }[] = [
    ...down.map((s) => ({ tone: 'bad' as const, text: `${s.label} is down`, go: onServices })),
    ...open.map((s) => ({ tone: 'warn' as const, text: `${s.label}: ${s.breaker} breaker is not closed`, go: onServices })),
    ...(stuck.length ? [{ tone: 'warn' as const, text: `${stuck.length} active ride${stuck.length > 1 ? 's' : ''} unchanged for over 10 minutes`, go: onOpen }] : []),
    ...(searching.length ? [{ tone: 'warn' as const, text: `${searching.length} traveller${searching.length > 1 ? 's' : ''} waiting for a partner`, go: onOpen }] : []),
  ];
  if (!items.length) return <p className="a-ok"><Icon name="checkCircle" size={16} />All clear. Every service is up and no ride is stuck.</p>;
  return (
    <ul className="a-alerts">
      {items.map((i) => (
        <li key={i.text} className={i.tone} onClick={i.go}>
          <Icon name={i.tone === 'bad' ? 'xCircle' : 'alert'} size={16} /><span>{i.text}</span><Icon name="chevronRight" size={16} />
        </li>
      ))}
    </ul>
  );
}

function DailyChart({ trips }: { trips: Trip[] }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i));
    return d;
  });
  const rows = days.map((d) => {
    const done = trips.filter((t) => t.status === 'COMPLETED' && new Date(t.updatedAt).toDateString() === d.toDateString());
    return { d, rides: done.length, fares: done.reduce((s, t) => s + t.fare.totalFare, 0) };
  });
  const max = Math.max(1, ...rows.map((r) => r.fares));
  return (
    <div className="a-chart">
      {rows.map((r) => (
        <div key={r.d.toISOString()} className="a-bar" title={`${r.rides} rides · ${fmtMoney(r.fares)}`}>
          <span className="a-bar-value">{r.fares ? fmtMoney(r.fares) : ''}</span>
          <span className="a-bar-fill" style={{ height: `${Math.max(2, (r.fares / max) * 100)}%` }} />
          <span className="a-bar-label">{r.d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</span>
          <span className="a-bar-sub">{r.rides} ride{r.rides === 1 ? '' : 's'}</span>
        </div>
      ))}
    </div>
  );
}

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: 'all', label: 'All statuses' }, { value: 'active', label: 'Active' },
  { value: 'COMPLETED', label: 'Completed' }, { value: 'CANCELLED', label: 'Cancelled' }, { value: 'NO_DRIVER_FOUND', label: 'No driver found' },
];

function RidesPage({ trips, drivers }: { trips: Trip[]; drivers: DriverView[] }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [vt, setVt] = useState<'all' | VehicleType>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const name = (id: string | null) => (id ? drivers.find((d) => d.driverId === id)?.name ?? id : null);
  const needle = q.trim().toLowerCase();
  const shown = trips.filter((t) =>
    (status === 'all' || (status === 'active' ? ACTIVE.includes(t.status) : t.status === status))
    && (vt === 'all' || t.vehicleType === vt)
    && (!needle || [t.id, placeName(t.pickup), placeName(t.dropoff), t.pickup.address, t.dropoff.address, t.driverId, name(t.driverId)]
      .some((x) => x?.toLowerCase().includes(needle))));
  const open = trips.find((t) => t.id === openId) ?? null;

  const exportCsv = () => {
    const cells = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Ride id', 'Created', 'Updated', 'Vehicle', 'Status', 'Reason', 'Pickup', 'Drop', 'Partner id', 'Partner',
      'Distance km', 'Fare INR', 'Peak multiplier', 'Payment', 'Rating'];
    const lines = shown.map((t) => [t.id, t.createdAt, t.updatedAt, vehicle(t.vehicleType).name, t.status, t.failureReason,
      placeName(t.pickup), placeName(t.dropoff), t.driverId, name(t.driverId), t.fare.distanceKm, t.fare.totalFare,
      t.fare.surgeMultiplier, t.paymentMethod, t.rating].map(cells).join(','));
    const blob = new Blob([[header.map(cells).join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `safar-rides-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <header className="a-head">
        <div><h1>Rides</h1><p className="muted">The latest {trips.length} rides. Select a ride for details and support actions.</p></div>
        <button className="btn btn-secondary" onClick={exportCsv} disabled={!shown.length}><Icon name="external" size={16} />Export CSV</button>
      </header>
      <div className="a-filters">
        <label className="a-search"><Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by place, partner or ride id" />
        </label>
        <label className="a-control"><select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select></label>
        <label className="a-control"><select value={vt} onChange={(e) => setVt(e.target.value as 'all' | VehicleType)} aria-label="Vehicle">
          <option value="all">All vehicles</option>
          {VEHICLES.map((v) => <option key={v.type} value={v.type}>{v.name}</option>)}
        </select></label>
        <span className="muted small">{shown.length} shown</span>
      </div>
      <div className={`a-split ${open ? 'with-detail' : ''}`}>
        <section className="card a-scroll">
          <table className="a-table a-clickable">
            <thead><tr><th>Time</th><th>Type</th><th>Pickup</th><th>Drop</th><th>Partner</th><th className="num">Fare</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id} className={t.id === openId ? 'on' : ''} onClick={() => setOpenId(t.id === openId ? null : t.id)}>
                  <td className="nowrap num">{fmtDate(t.createdAt)}, {fmtTime(t.createdAt)}</td>
                  <td>{vehicle(t.vehicleType).name}</td>
                  <td className="ellipsis">{placeName(t.pickup)}</td>
                  <td className="ellipsis">{placeName(t.dropoff)}</td>
                  <td className="ellipsis">{name(t.driverId) ?? <span className="muted">-</span>}</td>
                  <td className="num">{fmtMoney(t.fare.totalFare)}</td>
                  <td><TripStatusPill status={t.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <p className="a-empty">No rides match these filters.</p>}
        </section>
        {open && <RideDetail trip={open} partner={drivers.find((d) => d.driverId === open.driverId) ?? null} onClose={() => setOpenId(null)} />}
      </div>
    </>
  );
}

function RideDetail({ trip, partner, onClose }: { trip: Trip; partner: DriverView | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const act = async (what: 'cancel' | 'complete') => {
    const ask = what === 'cancel' ? 'Cancel this ride for the traveller and the partner?' : 'End this ride now? Use this only if the partner cannot.';
    if (!confirm(ask)) return;
    setBusy(true); setError(undefined);
    try { await api.tripAction(trip.id, what); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const f = trip.fare;
  return (
    <aside className="card a-detail">
      <div className="a-card-head">
        <h2>Ride details</h2>
        <button className="btn btn-ghost a-close" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
      </div>
      <div className="a-detail-body">
        <div className="a-detail-top"><TripStatusPill status={trip.status} /><span className="mono">{trip.id}</span></div>
        {trip.failureReason && <p className="muted small">Reason: {REASON[trip.failureReason] ?? trip.failureReason}</p>}
        <div className="a-legs">
          <div><span className="a-dot pickup" /><div><small>Pickup</small><b>{placeName(trip.pickup)}</b><em>{trip.pickup.address}</em></div></div>
          <div><span className="a-dot drop" /><div><small>Drop</small><b>{placeName(trip.dropoff)}</b><em>{trip.dropoff.address}</em></div></div>
        </div>
        <dl className="a-kv">
          <dt>Vehicle</dt><dd>{vehicle(trip.vehicleType).name}</dd>
          <dt>Partner</dt><dd>{partner ? <>{partner.name ?? partner.driverId} <NumberPlate number={partner.vehicleNumber} /></> : trip.driverId ?? 'Not assigned'}</dd>
          <dt>Fare</dt><dd>{fmtMoney(f.totalFare)}{f.surgeMultiplier > 1 && ` (peak ${f.surgeMultiplier.toFixed(1)}×)`}{f.estimated && ' · estimated'}</dd>
          <dt>Distance</dt><dd>{f.distanceKm.toFixed(1)} km · about {f.durationMinutes} min</dd>
          <dt>Payment</dt><dd>{trip.paymentMethod === 'UPI' ? 'UPI' : 'Cash'}</dd>
          <dt>Booked</dt><dd>{fmtDate(trip.createdAt)}, {fmtTime(trip.createdAt)}</dd>
          <dt>Updated</dt><dd>{fmtDate(trip.updatedAt)}, {fmtTime(trip.updatedAt)}</dd>
          {trip.rating && <><dt>Rating</dt><dd><span className="rating"><Icon name="star" size={13} filled />{trip.rating}</span></dd></>}
        </dl>
        {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
        {(trip.status === 'REQUESTED' || trip.status === 'DRIVER_ASSIGNED') && (
          <button className="btn btn-danger btn-block" disabled={busy} onClick={() => act('cancel')}>Cancel ride</button>
        )}
        {trip.status === 'IN_PROGRESS' && (
          <button className="btn btn-secondary btn-block" disabled={busy} onClick={() => act('complete')}>End ride on partner's behalf</button>
        )}
      </div>
    </aside>
  );
}

function PartnersPage({ drivers, trips, suspended }: { drivers: DriverView[]; trips: Trip[]; suspended: string[] }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'online' | 'offline' | 'suspended'>('all');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const needle = q.trim().toLowerCase();
  const isSuspended = (id: string) => suspended.includes(id);
  const shown = drivers.filter((d) => {
    const online = !d.stale && d.status !== 'OFFLINE';
    const okFilter = filter === 'all' || (filter === 'suspended' ? isSuspended(d.driverId) : filter === 'online' ? online : !online);
    return okFilter && (!needle || [d.name, d.driverId, d.vehicleNumber].some((x) => x?.toLowerCase().includes(needle)));
  });
  const toggle = async (id: string) => {
    const s = isSuspended(id);
    if (!confirm(s ? 'Reinstate this partner? They can go on duty again.' : 'Suspend this partner? They go off duty now and cannot take rides until reinstated.')) return;
    setBusy(id); setError(undefined);
    try { await (s ? api.reinstateDriver(id) : api.suspendDriver(id)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(undefined); }
  };
  return (
    <>
      <header className="a-head">
        <div><h1>Partners</h1><p className="muted">Everyone who signed up in the Partner app. Ride counts and earnings cover the latest {trips.length} rides.</p></div>
      </header>
      <div className="a-filters">
        <label className="a-search"><Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, mobile or vehicle number" />
        </label>
        <Segmented value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'All' }, { value: 'online', label: 'On duty' }, { value: 'offline', label: 'Off duty' }, { value: 'suspended', label: 'Suspended' },
        ]} />
        <span className="muted small">{shown.length} shown</span>
      </div>
      {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
      <section className="card a-scroll">
        <table className="a-table">
          <thead><tr><th>Partner</th><th>Mobile</th><th>Vehicle</th><th className="num">Rating</th><th className="num">Rides</th><th className="num">Earnings</th><th>Last seen</th><th>Status</th><th /></tr></thead>
          <tbody>
            {shown.map((d) => {
              const done = trips.filter((t) => t.driverId === d.driverId && t.status === 'COMPLETED');
              return (
                <tr key={d.driverId}>
                  <td><div className="a-person"><span className="avatar">{(d.name ?? 'P').slice(0, 1)}</span>{d.name ?? d.driverId}</div></td>
                  <td className="mono">{d.driverId.replace(/^partner-/, '+91 ')}</td>
                  <td className="nowrap">{vehicle(d.vehicleType).name} <NumberPlate number={d.vehicleNumber} /></td>
                  <td className="num">{d.rating.toFixed(1)}</td>
                  <td className="num">{done.length}</td>
                  <td className="num">{fmtMoney(done.reduce((s, t) => s + t.fare.totalFare, 0))}</td>
                  <td className="nowrap num">{fmtDate(d.lastSeen)}, {fmtTime(d.lastSeen)}</td>
                  <td>{isSuspended(d.driverId) ? <Badge tone="bad" icon="xCircle">Suspended</Badge> : <DriverStatusPill status={d.status} stale={d.stale} />}</td>
                  <td className="num">
                    <button className={`btn ${isSuspended(d.driverId) ? 'btn-secondary' : 'btn-danger'} a-btn-sm`} disabled={busy === d.driverId}
                            onClick={() => toggle(d.driverId)}>{isSuspended(d.driverId) ? 'Reinstate' : 'Suspend'}</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!shown.length && <p className="a-empty">No partners match.</p>}
      </section>
    </>
  );
}

function ServicesPage({ health }: { health?: Health }) {
  return (
    <>
      <header className="a-head">
        <div><h1>Services</h1><p className="muted">Health of the four backend services and their circuit breakers, checked every 2 seconds.</p></div>
      </header>
      <div className="a-services">
        {SERVICES.map((s) => {
          const h = health?.[s.name];
          return (
            <div key={s.name} className="card a-service">
              <div className="a-service-head"><strong className="mono">{s.label}</strong><HealthPill status={h?.status} /></div>
              <div className="muted small">{s.role}</div>
              {s.breaker && (
                <div className="a-breaker">
                  <span className="muted small">Circuit breaker: {s.breaker}</span>
                  <BreakerPill state={h?.breaker} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

const AUDIT_LABEL: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' | 'info' }> = {
  'admin.login': { label: 'Admin sign-in', tone: 'info' },
  'admin.login-failed': { label: 'Failed admin sign-in', tone: 'bad' },
  'ride.support-cancel': { label: 'Ride cancelled by support', tone: 'warn' },
  'ride.complete': { label: 'Ride completed by support', tone: 'neutral' },
  'partner.suspend': { label: 'Partner suspended', tone: 'bad' },
  'partner.reinstate': { label: 'Partner reinstated', tone: 'good' },
  'partner.delete': { label: 'Partner removed', tone: 'warn' },
  'account.delete': { label: 'Account deleted by its owner', tone: 'warn' },
  'data.export': { label: 'Personal data downloaded', tone: 'neutral' },
};

/** Who did what: sign-ins, support actions, account deletions and data downloads (newest first). */
function AuditPage() {
  const { data: entries, error } = usePoll(() => api.audit(300), 10_000, []);
  const [filter, setFilter] = useState('');
  const shown = (entries ?? []).filter((e: AuditEntry) => !filter
    || [e.action, AUDIT_LABEL[e.action]?.label, e.actor, e.target, e.detail, e.ip].some((x) => x?.toLowerCase().includes(filter.toLowerCase())));
  return (
    <>
      <header className="a-head">
        <div>
          <h1>Audit log</h1>
          <p className="muted">Admin sign-ins, support actions on rides and partners, data downloads and account deletions. People who deleted their account appear by pseudonym.</p>
        </div>
        <div className="a-head-controls">
          <label className="a-control"><Icon name="search" size={16} />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search actions, people, rides" aria-label="Search the audit log" />
          </label>
        </div>
      </header>
      <section className="card">
        {error && <p className="error"><Icon name="alert" size={16} />{String(error)}</p>}
        <table className="a-table">
          <thead><tr><th>When</th><th>Action</th><th>By</th><th>On</th><th>Details</th><th>From</th></tr></thead>
          <tbody>
            {shown.map((e, i) => {
              const l = AUDIT_LABEL[e.action] ?? { label: e.action, tone: 'neutral' as const };
              return (
                <tr key={`${e.at}-${i}`}>
                  <td className="nowrap">{fmtDate(e.at)} {fmtTime(e.at)}</td>
                  <td><Badge tone={l.tone}>{l.label}</Badge></td>
                  <td className="mono">{e.actor}</td>
                  <td className="mono">{e.target ?? ''}</td>
                  <td className="muted">{e.detail ?? ''}</td>
                  <td className="mono muted">{e.ip ?? ''}</td>
                </tr>
              );
            })}
            {entries && shown.length === 0 && <tr><td colSpan={6} className="muted">Nothing recorded yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

function Tile({ icon, label, value, sub }: { icon: IconName; label: string; value: number | string; sub: string }) {
  return (
    <div className="card a-tile">
      <div className="a-tile-label"><span className="a-tile-icon"><Icon name={icon} size={16} /></span>{label}</div>
      <div className="a-tile-value">{typeof value === 'number' ? <CountUp to={value} /> : value}</div>
      <div className="muted small">{sub}</div>
    </div>
  );
}

/** Counts smoothly to each new value instead of jumping. */
function CountUp({ to }: { to: number }) {
  const [shown, setShown] = useState(to);
  const from = useRef(to);
  useEffect(() => {
    const start = from.current;
    if (start === to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(to); from.current = to; return; }
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 700);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(start + (to - start) * eased));
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = to;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = to; };
  }, [to]);
  return <>{shown.toLocaleString('en-IN')}</>;
}

function HealthPill({ status }: { status?: string }) {
  const up = status === 'UP';
  if (!status) return <Badge>Checking</Badge>;
  return up ? <Badge tone="good" icon="checkCircle">Up</Badge> : <Badge tone="bad" icon="xCircle">Down</Badge>;
}

function BreakerPill({ state }: { state?: BreakerState }) {
  if (!state) return <Badge>Unknown</Badge>;
  const map: Record<string, { tone: 'good' | 'warn' | 'bad'; icon: IconName; label: string }> = {
    CLOSED: { tone: 'good', icon: 'checkCircle', label: 'Closed' },
    HALF_OPEN: { tone: 'warn', icon: 'alert', label: 'Half-open' },
    OPEN: { tone: 'bad', icon: 'xCircle', label: 'Open' },
  };
  const s = map[state.state];
  const rate = state.failureRate.startsWith('-') ? 'n/a' : state.failureRate.replace(/\.\d+%/, '%');
  return (
    <span className="a-breaker-state" title={`${state.failedCalls}/${state.bufferedCalls} failed · ${state.notPermittedCalls} rejected while open`}>
      {s ? <Badge tone={s.tone} icon={s.icon}>{s.label}</Badge> : <Badge icon="help">{state.state}</Badge>}
      <span className="muted small">{rate} failed · {state.notPermittedCalls} short-circuited</span>
    </span>
  );
}

const REASON: Record<string, string> = {
  NO_DRIVERS_AVAILABLE: 'all drivers busy',
  LOCATION_SERVICE_UNAVAILABLE: 'location service down',
  MATCH_TIMEOUT: 'matching timed out',
  RIDER_CANCELLED: 'by rider',
  RIDER_NO_SHOW: 'rider no-show',
  SUPPORT_CANCELLED: 'by Safar support',
};

/** An active trip's road route, faint, so the live fleet stays readable. */
function TripRoute({ from, to }: { from: GeoPoint; to: GeoPoint }) {
  const { route } = useRoute(from, to);
  if (!route) return null;
  return <Polyline positions={route.points} interactive={false}
                   pathOptions={{ color: '#1a56db', weight: 3, opacity: 0.5, dashArray: route.source === 'road' ? undefined : '4 6' }} />;
}

const haversine = (d: { latitude: number; longitude: number }, c: { lat: number; lon: number }) => {
  const r = Math.PI / 180;
  const h = Math.sin(((c.lat - d.latitude) * r) / 2) ** 2
    + Math.cos(d.latitude * r) * Math.cos(c.lat * r) * Math.sin(((c.lon - d.longitude) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
