import { useEffect, useRef, useState } from 'react';
import { saveSession, signOut, useSession } from '../shared/auth';
import { Polyline, Rectangle, Tooltip } from 'react-leaflet';
import { api, auth, type BreakerState, type GeoPoint, type ServiceName, type VehicleType } from '../shared/api';
import { FlyTo, MapBase } from '../shared/MapBase';
import { driverColor, driverIcon } from '../shared/icons';
import { STATUS, SURGE_MAX, SURGE_RAMP, surgeColor } from '../shared/colors';
import { DriverStatusPill, Legend, Segmented, TripStatusPill } from '../shared/ui';
import { INDIA_CENTER, INDIA_ZOOM, fmtMoney, fmtTime, geohashBounds, offset, placeName } from '../shared/geo';
import { usePoll } from '../shared/hooks';
import { MovingMarker, useRoute } from '../shared/route';
import { VEHICLES, vehicle } from '../shared/vehicles';

const SERVICES: { name: ServiceName; label: string; breaker?: string; role: string }[] = [
  { name: 'trip', label: 'trip-service', breaker: 'pricing', role: 'Rides API · REST → pricing' },
  { name: 'matching', label: 'matching-service', breaker: 'location', role: 'Dispatch · gRPC → location' },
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
    <div className="a-app">
      <header className="a-top">
        <div className="a-brand"><span className="a-logo">S</span>Safar <b>Admin</b></div>
      </header>
      <main className="a-main">
        <form className="a-card a-login" onSubmit={submit}>
          <div className="a-login-logo">S</div>
          <h2>Operations <span className="grad-text">sign-in</span></h2>
          <p className="muted small">./run.sh prints the admin password when it starts (also saved in ~/.safar/secrets).</p>
          <input className="a-input" type="password" autoFocus autoComplete="current-password" value={password}
                 placeholder="Admin password" onChange={(e) => setPassword(e.target.value)} />
          {error && <p className="error">{error}</p>}
          <button className="a-btn" disabled={busy || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </main>
    </div>
  );
}

function Console() {
  const [type, setType] = useState<VehicleType>('AUTO');
  const { data: cities } = usePoll(() => api.cities(), 600_000);
  const [spikeAt, setSpikeAt] = useState('Bengaluru');
  const [view, setView] = useState('All India');
  const [spikeMsg, setSpikeMsg] = useState<string>();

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

  const spike = async () => {
    const center = cities?.find((c) => c.name === spikeAt);
    if (!center) return;
    await api.bringDrivers(center); // demo: make sure there are drivers there to dispatch
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => api.requestTrip({
      riderId: `spike-${Date.now().toString(36)}-${i}`,
      vehicleType: type,
      paymentMethod: i % 3 === 0 ? 'CASH' : 'UPI',
      pickup: offset(center, Math.random() * 0.6, Math.random() * 360),
      dropoff: offset(center, 2 + Math.random() * 3, Math.random() * 360),
    })));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    setSpikeMsg(`Sent ${ok}/12 ${vehicle(type).name} requests near ${spikeAt}. Peak pricing updates within ~10 s.`);
  };

  return (
    <div className="a-app">
      <header className="a-top">
        <div className="a-brand"><span className="a-logo">S</span>Safar <b>Admin</b></div>
        <nav>
          <a href="/" target="_blank" rel="noreferrer">Traveller app ↗</a>
          <a href="/driver/" target="_blank" rel="noreferrer">Partner app ↗</a>
          <a href="#" onClick={(e) => { e.preventDefault(); signOut(); }}>Sign out</a>
        </nav>
      </header>

      <main className="a-main">
        <div className="a-tiles stagger">
          <Tile label="Drivers online" value={live.length}
                sub={VEHICLES.map((v) => `${live.filter((d) => d.vehicleType === v.type).length} ${v.name}`).join(' · ')} />
          <Tile label="Rides in progress" value={active.length} sub={`${unmatched} requests went unmatched`} />
          <Tile label="Completed rides" value={completed.length} sub={`${fmtMoney(gmv)} gross fares`} />
          <Tile label={`Peak pricing · ${vehicle(type).name}`} value={`${peak.toFixed(1)}×`}
                sub={`${typeZones.filter((z) => z.surgeMultiplier > 1).length} of ${typeZones.length} active zones in peak`} />
        </div>

        <div className="a-services stagger">
          {SERVICES.map((s) => {
            const h = health?.[s.name];
            return (
              <div key={s.name} className="a-card a-service">
                <div className="a-service-head"><strong>{s.label}</strong><HealthPill status={h?.status} /></div>
                <div className="muted small">{s.role}</div>
                {s.breaker && (
                  <div className="a-breaker">
                    <span className="muted small">Circuit breaker → {s.breaker}</span>
                    <BreakerPill state={h?.breaker} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="a-grid">
          <div className="a-card a-mapcard">
            <div className="a-map-head">
              <h2>Live map ·{' '}
                <select className="a-select a-view" value={view} onChange={(e) => setView(e.target.value)}>
                  <option>All India</option>
                  {cities?.map((c) => <option key={c.name} value={c.name}>{c.name} ({live.filter((d) => haversine(d, c) < 30).length})</option>)}
                </select>
              </h2>
              <Segmented value={type} onChange={setType} options={VEHICLES.map((v) => ({ value: v.type, label: v.name }))} />
            </div>
            <div className="a-map">
              <MapBase>
                <FlyTo target={view === 'All India' ? INDIA_CENTER : cities?.find((c) => c.name === view)}
                       zoom={view === 'All India' ? INDIA_ZOOM : 12} />
                {typeZones.map((z) => (
                  <Rectangle key={z.zone} bounds={geohashBounds(z.geohash)}
                             pathOptions={{ color: surgeColor(z.surgeMultiplier), weight: 1, fillColor: surgeColor(z.surgeMultiplier), fillOpacity: z.surgeMultiplier > 1 ? 0.45 : 0.12 }}>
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
                    <Tooltip>{d.name ?? d.driverId} · {d.vehicleNumber ?? ''} · {d.status === 'BUSY' ? 'on a ride' : 'free'} · ★ {d.rating.toFixed(1)}</Tooltip>
                  </MovingMarker>
                ))}
              </MapBase>
              <div className="a-legend">
                <Legend items={[
                  { color: STATUS.good, label: 'Free', glyph: '●' },
                  { color: STATUS.serious, label: 'On a ride', glyph: '◆' },
                ]} />
                <div className="a-ramp">
                  <span className="small">Peak</span>
                  <span className="a-ramp-bar" style={{ background: `linear-gradient(90deg, ${SURGE_RAMP.join(',')})` }} />
                  <span className="small">1.0× – {SURGE_MAX.toFixed(1)}×</span>
                </div>
              </div>
            </div>
          </div>

          <div className="a-side">
            <div className="a-card">
              <h2>Load test</h2>
              <p className="muted small">Fire 12 {vehicle(type).name} requests around one place to watch dispatch and peak pricing react.</p>
              <div className="row gap">
                <select className="a-select" value={spikeAt} onChange={(e) => setSpikeAt(e.target.value)}>
                  {cities?.map((c) => <option key={c.name} value={c.name}>{c.name}, {c.state}</option>)}
                </select>
                <button className="a-btn" onClick={spike}>Demand spike ×12</button>
              </div>
              {spikeMsg && <p className="muted small">{spikeMsg}</p>}
            </div>
            <div className="a-card">
              <h2>Pricing zones · {vehicle(type).name}</h2>
              {!typeZones.length ? <p className="muted small">No activity yet.</p> : (
                <table className="a-table">
                  <thead><tr><th>Zone</th><th className="num">Requests</th><th className="num">Free drivers</th><th className="num">Multiplier</th></tr></thead>
                  <tbody>
                    {typeZones.slice(0, 8).map((z) => (
                      <tr key={z.zone}>
                        <td><span className="a-swatch" style={{ background: surgeColor(z.surgeMultiplier) }} />{z.geohash}</td>
                        <td className="num">{z.demand}</td><td className="num">{z.supply}</td>
                        <td className="num"><strong>{z.surgeMultiplier.toFixed(1)}×</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        <div className="a-tables">
          <div className="a-card">
            <h2>Recent rides</h2>
            <table className="a-table">
              <thead><tr><th>Time</th><th>Type</th><th>Pickup → Drop</th><th>Driver</th><th className="num">Fare</th><th>Pay</th><th>Status</th></tr></thead>
              <tbody>
                {trips?.slice(0, 12).map((t) => (
                  <tr key={t.id}>
                    <td className="nowrap">{fmtTime(t.createdAt)}</td>
                    <td>{vehicle(t.vehicleType).name}</td>
                    <td className="ellipsis">{placeName(t.pickup)} → {placeName(t.dropoff)}</td>
                    <td className="mono">{t.driverId ?? <span className="muted">—</span>}</td>
                    <td className="num">{fmtMoney(t.fare.totalFare)}
                      {t.fare.surgeMultiplier > 1 && <span className="muted small"> {t.fare.surgeMultiplier.toFixed(1)}×</span>}
                      {t.fare.estimated && <span className="muted small"> est.</span>}</td>
                    <td>{t.paymentMethod === 'UPI' ? 'UPI' : 'Cash'}</td>
                    <td><TripStatusPill status={t.status} />
                      {t.rating && <span className="small" title="Rider's rating"> ★{t.rating}</span>}
                      {t.failureReason && <div className="muted small">{REASON[t.failureReason] ?? t.failureReason}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="a-card">
            <h2>{vehicle(type).name} drivers online</h2>
            <table className="a-table">
              <thead><tr><th>Driver</th><th>Vehicle no.</th><th className="num">Rating</th><th>Status</th></tr></thead>
              <tbody>
                {liveOfType.slice(0, 12).map((d) => (
                  <tr key={d.driverId}>
                    <td>{d.name ?? d.driverId}{d.driverId.startsWith('sim-') && <span className="a-sim" title="Driven by the fleet simulator">sim</span>}</td>
                    <td className="mono">{d.vehicleNumber ?? '—'}</td>
                    <td className="num">{d.rating.toFixed(1)}</td>
                    <td><DriverStatusPill status={d.status} stale={d.stale} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: number | string; sub: string }) {
  return (
    <div className="a-card a-tile">
      <div className="a-tile-label">{label}</div>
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
  if (!status) return <span className="pill muted">…</span>;
  return <span className="pill"><span className="pill-dot" style={{ background: up ? STATUS.good : STATUS.critical }}>{up ? '✓' : '✕'}</span>{up ? 'Up' : 'Down'}</span>;
}

function BreakerPill({ state }: { state?: BreakerState }) {
  if (!state) return <span className="pill muted">unknown</span>;
  const map: Record<string, { color: string; glyph: string; label: string }> = {
    CLOSED: { color: STATUS.good, glyph: '✓', label: 'Closed' },
    HALF_OPEN: { color: STATUS.warning, glyph: '◐', label: 'Half-open' },
    OPEN: { color: STATUS.critical, glyph: '✕', label: 'Open' },
  };
  const s = map[state.state] ?? { color: STATUS.neutral, glyph: '?', label: state.state };
  const rate = state.failureRate.startsWith('-') ? '—' : state.failureRate.replace(/\.\d+%/, '%');
  return (
    <span className="pill" title={`${state.failedCalls}/${state.bufferedCalls} failed · ${state.notPermittedCalls} rejected while open`}>
      <span className="pill-dot" style={{ background: s.color }}>{s.glyph}</span>{s.label}
      <span className="muted small">&nbsp;{rate} fail · {state.notPermittedCalls} short-circuited</span>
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
                   pathOptions={{ color: '#c9b8ff', weight: 3, opacity: 0.55, dashArray: route.source === 'road' ? undefined : '4 6' }} />;
}

const haversine = (d: { latitude: number; longitude: number }, c: { lat: number; lon: number }) => {
  const r = Math.PI / 180;
  const h = Math.sin(((c.lat - d.latitude) * r) / 2) ** 2
    + Math.cos(d.latitude * r) * Math.cos(c.lat * r) * Math.sin(((c.lon - d.longitude) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
