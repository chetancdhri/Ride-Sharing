import { useEffect, useRef, useState } from 'react';
import { saveSession, signOut, useSession } from '../shared/auth';
import { Polyline, Rectangle, Tooltip } from 'react-leaflet';
import { api, auth, type BreakerState, type GeoPoint, type ServiceName, type VehicleType } from '../shared/api';
import { FlyTo, MapBase } from '../shared/MapBase';
import { driverColor, driverIcon } from '../shared/icons';
import { STATUS, SURGE_MAX, SURGE_RAMP, surgeColor } from '../shared/colors';
import { Badge, DriverStatusPill, Legend, Segmented, TripStatusPill } from '../shared/ui';
import { Icon, Logo, type IconName } from '../shared/Icon';
import { INDIA_CENTER, INDIA_ZOOM, fmtMoney, fmtTime, geohashBounds, placeName } from '../shared/geo';
import { usePoll } from '../shared/hooks';
import { MovingMarker, useRoute } from '../shared/route';
import { VEHICLES, vehicle } from '../shared/vehicles';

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
          <p className="muted small">./run.sh prints the admin password when it starts (also saved in ~/.safar/secrets).</p>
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

function Console() {
  const [type, setType] = useState<VehicleType>('AUTO');
  const { data: cities } = usePoll(() => api.cities(), 600_000);
  const [view, setView] = useState('All India');

  const { data: drivers } = usePoll(() => api.drivers(), 2000);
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
    return Object.fromEntries(entries) as Record<ServiceName, { status: string; breaker?: BreakerState }>;
  }, 2000);

  const live = drivers?.filter((d) => !d.stale && d.status !== 'OFFLINE') ?? [];
  const liveOfType = live.filter((d) => d.vehicleType === type);
  const active = trips?.filter((t) => ['REQUESTED', 'DRIVER_ASSIGNED', 'IN_PROGRESS'].includes(t.status)) ?? [];
  const completed = trips?.filter((t) => t.status === 'COMPLETED') ?? [];
  const gmv = completed.reduce((s, t) => s + t.fare.totalFare, 0);
  const unmatched = trips?.filter((t) => t.status === 'NO_DRIVER_FOUND').length ?? 0;
  const typeZones = zones?.filter((z) => z.vehicleType === type) ?? [];
  const peak = typeZones.reduce((m, z) => Math.max(m, z.surgeMultiplier), 1);



  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const servicesDown = SERVICES.filter((x) => health?.[x.name] && health[x.name].status !== 'UP').length;
  const NAV: { id: string; label: string; icon: IconName; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: 'grid' },
    { id: 'live', label: 'Live map', icon: 'map' },
    { id: 'rides', label: 'Rides', icon: 'list', count: active.length },
    { id: 'drivers', label: 'Drivers', icon: 'users', count: live.length },
    { id: 'services', label: 'Services', icon: 'server', count: servicesDown || undefined },
  ];

  return (
    <div className="a-app">
      <aside className="a-nav">
        <div className="a-nav-brand"><Logo size={30} /><div><b>Safar</b><span>Operations</span></div></div>
        <nav>
          {NAV.map((n) => (
            <a key={n.id} href={`#${n.id}`} onClick={go(n.id)}>
              <Icon name={n.icon} size={17} /><span>{n.label}</span>
              {n.count !== undefined && <em className={n.id === 'services' ? 'bad' : ''}>{n.count}</em>}
            </a>
          ))}
        </nav>
        <div className="a-nav-group">Apps</div>
        <nav>
          <a href="/" target="_blank" rel="noreferrer"><Icon name="user" size={17} /><span>Traveller app</span><Icon name="external" size={14} className="a-ext" /></a>
          <a href="/driver/" target="_blank" rel="noreferrer"><Icon name="car" size={17} /><span>Partner app</span><Icon name="external" size={14} className="a-ext" /></a>
        </nav>
        <div className="a-nav-foot">
          <a href="#" onClick={(e) => { e.preventDefault(); signOut(); }}><Icon name="logout" size={17} /><span>Sign out</span></a>
        </div>
      </aside>

      <main className="a-main">
        <header className="a-head" id="overview">
          <div>
            <h1>Operations overview</h1>
            <p className="muted">Live view of rides, drivers and pricing across India. Updates every few seconds.</p>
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
          <Tile icon="users" label="Drivers online" value={live.length}
                sub={VEHICLES.map((v) => `${live.filter((d) => d.vehicleType === v.type).length} ${v.name}`).join(' · ')} />
          <Tile icon="route" label="Rides in progress" value={active.length} sub={`${unmatched} requests went unmatched`} />
          <Tile icon="checkCircle" label="Completed rides" value={completed.length} sub={`${fmtMoney(gmv)} gross fares`} />
          <Tile icon="trend" label={`Peak pricing · ${vehicle(type).name}`} value={`${peak.toFixed(1)}×`}
                sub={`${typeZones.filter((z) => z.surgeMultiplier > 1).length} of ${typeZones.length} active zones in peak`} />
        </div>

        <div className="a-grid" id="live">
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
                      {z.demand} requests (5 min) · {z.supply} free drivers (2 min)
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
                <Legend items={[
                  { color: STATUS.good, label: 'Free' },
                  { color: STATUS.serious, label: 'On a ride' },
                ]} />
                <div className="a-ramp">
                  <span className="small">Peak</span>
                  <span className="a-ramp-bar" style={{ background: `linear-gradient(90deg, ${SURGE_RAMP.join(',')})` }} />
                  <span className="small">1.0× to {SURGE_MAX.toFixed(1)}×</span>
                </div>
              </div>
            </div>
          </section>

          <section className="card a-side">
            <div className="a-card-head"><h2>Pricing zones</h2><span className="muted small">{vehicle(type).name}</span></div>
            {!typeZones.length ? <p className="a-empty">No activity yet.</p> : (
              <table className="a-table">
                <thead><tr><th>Zone</th><th className="num">Requests</th><th className="num">Free</th><th className="num">Multiplier</th></tr></thead>
                <tbody>
                  {typeZones.slice(0, 10).map((z) => (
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

        <section className="card" id="rides">
          <div className="a-card-head"><h2>Recent rides</h2><span className="muted small">Latest {Math.min(15, trips?.length ?? 0)} of {trips?.length ?? 0}</span></div>
          <div className="a-scroll">
            <table className="a-table">
              <thead><tr><th>Time</th><th>Type</th><th>Pickup</th><th>Drop</th><th>Driver</th><th className="num">Fare</th><th>Payment</th><th>Status</th></tr></thead>
              <tbody>
                {trips?.slice(0, 15).map((t) => (
                  <tr key={t.id}>
                    <td className="nowrap num">{fmtTime(t.createdAt)}</td>
                    <td>{vehicle(t.vehicleType).name}</td>
                    <td className="ellipsis">{placeName(t.pickup)}</td>
                    <td className="ellipsis">{placeName(t.dropoff)}</td>
                    <td className="mono">{t.driverId ?? <span className="muted">-</span>}</td>
                    <td className="num">{fmtMoney(t.fare.totalFare)}
                      {t.fare.surgeMultiplier > 1 && <span className="muted small"> {t.fare.surgeMultiplier.toFixed(1)}×</span>}
                      {t.fare.estimated && <span className="muted small"> est.</span>}</td>
                    <td>{t.paymentMethod === 'UPI' ? 'UPI' : 'Cash'}</td>
                    <td><div className="a-status"><TripStatusPill status={t.status} />
                      {t.rating && <span className="rating small" title="Rider's rating"><Icon name="star" size={12} filled />{t.rating}</span>}</div>
                      {t.failureReason && <div className="muted small">{REASON[t.failureReason] ?? t.failureReason}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!trips?.length && <p className="a-empty">No rides yet.</p>}
          </div>
        </section>

        <section className="card" id="drivers">
          <div className="a-card-head"><h2>Drivers online</h2><span className="muted small">{vehicle(type).name} · {liveOfType.length}</span></div>
          <div className="a-scroll">
            <table className="a-table">
              <thead><tr><th>Driver</th><th>Vehicle no.</th><th className="num">Rating</th><th>Status</th></tr></thead>
              <tbody>
                {liveOfType.slice(0, 15).map((d) => (
                  <tr key={d.driverId}>
                    <td>{d.name ?? d.driverId}</td>
                    <td className="mono">{d.vehicleNumber ?? '-'}</td>
                    <td className="num">{d.rating.toFixed(1)}</td>
                    <td><DriverStatusPill status={d.status} stale={d.stale} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!liveOfType.length && <p className="a-empty">No {vehicle(type).name} drivers on duty right now.</p>}
          </div>
        </section>

        <section id="services">
          <h2 className="a-section-title">Service health</h2>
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
        </section>
      </main>
    </div>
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
