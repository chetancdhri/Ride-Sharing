import { useState } from 'react';
import { Marker, Polyline, Rectangle, Tooltip } from 'react-leaflet';
import { api, type BreakerState, type ServiceName, type VehicleType } from '../api';
import { MapBase } from '../components/MapBase';
import { driverColor, driverIcon } from '../components/icons';
import { STATUS, SURGE_MAX, SURGE_RAMP, surgeColor } from '../components/colors';
import { Card, DriverStatusPill, Legend, Segmented, TripStatusPill } from '../components/ui';
import { PLACES, fmtMoney, geohashBounds, offset } from '../geo';
import { usePoll } from '../hooks';
import { simulator, useSimulator } from '../sim/simulator';
import { placeName } from './RiderPage';

const SERVICES: { name: ServiceName; label: string; breaker?: string; role: string }[] = [
  { name: 'trip', label: 'trip-service', breaker: 'pricing', role: 'Trips API · REST → pricing' },
  { name: 'matching', label: 'matching-service', breaker: 'location', role: 'Dispatch · gRPC → location' },
  { name: 'location', label: 'location-service', role: 'Redis GEO index · gRPC server' },
  { name: 'pricing', label: 'pricing-service', role: 'Quotes · surge engine' },
];

export default function OpsPage() {
  const sim = useSimulator();
  const [zoneType, setZoneType] = useState<VehicleType>('CAR');
  const [spikeAt, setSpikeAt] = useState(PLACES[0].name);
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
  const available = live.filter((d) => d.status === 'AVAILABLE').length;
  const onTrip = live.filter((d) => d.status === 'BUSY').length;
  const activeTrips = trips?.filter((t) => ['REQUESTED', 'DRIVER_ASSIGNED', 'IN_PROGRESS'].includes(t.status)) ?? [];
  const typeZones = zones?.filter((z) => z.vehicleType === zoneType) ?? [];
  const peak = typeZones.reduce((m, z) => Math.max(m, z.surgeMultiplier), 1);
  const recent = trips?.slice(0, 12) ?? [];
  const unmatched = trips?.filter((t) => t.status === 'NO_DRIVER_FOUND').length ?? 0;

  const spike = async () => {
    const center = PLACES.find((p) => p.name === spikeAt)!.point;
    const type: VehicleType = zoneType;
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => api.requestTrip({
      riderId: `spike-${Date.now().toString(36)}-${i}`,
      type: type === 'BIKE' ? 'DELIVERY' : 'RIDE',
      vehicleType: type,
      pickup: offset(center, Math.random() * 0.6, Math.random() * 360),
      dropoff: offset(center, 2 + Math.random() * 3, Math.random() * 360),
    })));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    setSpikeMsg(`Sent ${ok}/12 ${type === 'BIKE' ? 'delivery orders' : 'ride requests'} near ${spikeAt}. Surge updates within ~10 s.`);
  };

  return (
    <div className="ops">
      <div className="tiles">
        <Tile label="Drivers available" value={available} sub={`${live.length} online`} />
        <Tile label="Drivers on a trip" value={onTrip} sub={live.length ? `${Math.round((onTrip / live.length) * 100)}% utilisation` : '—'} />
        <Tile label="Active trips" value={activeTrips.length} sub={`${unmatched} unmatched so far`} />
        <Tile label={`Peak surge · ${zoneType === 'CAR' ? 'cars' : 'bikes'}`} value={`${peak.toFixed(1)}×`}
              sub={`${typeZones.filter((z) => z.surgeMultiplier > 1).length} of ${typeZones.length} active zones surging`} />
      </div>

      <div className="services">
        {SERVICES.map((s) => {
          const h = health?.[s.name];
          return (
            <div key={s.name} className="service">
              <div className="service-head">
                <strong>{s.label}</strong>
                <HealthPill status={h?.status} />
              </div>
              <div className="muted small">{s.role}</div>
              {s.breaker && (
                <div className="breaker">
                  <span className="muted small">Circuit breaker → {s.breaker}</span>
                  <BreakerPill state={h?.breaker} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="ops-main">
        <div className="ops-map">
          <MapBase zoom={12}>
            {typeZones.map((z) => (
              <Rectangle key={z.zone} bounds={geohashBounds(z.geohash)}
                         pathOptions={{ color: surgeColor(z.surgeMultiplier), weight: 1, fillColor: surgeColor(z.surgeMultiplier), fillOpacity: z.surgeMultiplier > 1 ? 0.45 : 0.12 }}>
                <Tooltip sticky>
                  <strong>{z.geohash}</strong> · {z.surgeMultiplier.toFixed(1)}× surge<br />
                  {z.demand} requests (5 min) · {z.supply} available drivers (2 min)
                </Tooltip>
                {z.surgeMultiplier > 1 && (
                  <Tooltip permanent direction="center" className="zone-label">{z.surgeMultiplier.toFixed(1)}×</Tooltip>
                )}
              </Rectangle>
            ))}
            {activeTrips.filter((t) => t.status !== 'REQUESTED').map((t) => (
              <Polyline key={t.id} positions={[[t.pickup.lat, t.pickup.lon], [t.dropoff.lat, t.dropoff.lon]]}
                        pathOptions={{ color: '#191919', weight: 2, opacity: 0.35, dashArray: '4 6' }} />
            ))}
            {drivers?.filter((d) => d.status !== 'OFFLINE').map((d) => (
              <Marker key={d.driverId} position={[d.latitude, d.longitude]}
                      icon={driverIcon(d.vehicleType, driverColor(d.status, d.stale))}>
                <Tooltip>{d.driverId} · {d.stale ? 'no signal' : d.status.toLowerCase()} · ★ {d.rating.toFixed(1)}</Tooltip>
              </Marker>
            ))}
          </MapBase>
          <div className="map-legend">
            <Legend items={[
              { color: STATUS.good, label: 'Available', glyph: '●' },
              { color: STATUS.serious, label: 'On a trip', glyph: '◆' },
              { color: STATUS.neutral, label: 'No signal', glyph: '?' },
            ]} />
            <div className="ramp">
              <span className="small">Surge</span>
              <span className="ramp-bar" style={{ background: `linear-gradient(90deg, ${SURGE_RAMP.join(',')})` }} />
              <span className="small">1.0× – {SURGE_MAX.toFixed(1)}×</span>
            </div>
          </div>
        </div>

        <aside className="ops-side">
          <Card title="Controls" actions={<Segmented value={zoneType} onChange={setZoneType}
                options={[{ value: 'CAR', label: 'Cars' }, { value: 'BIKE', label: 'Bikes' }]} />}>
            <div className="control">
              <label className="switch"><input type="checkbox" checked={sim.enabled}
                onChange={(e) => simulator.setEnabled(e.target.checked)} /> Fleet simulator</label>
              <span className="muted small">{sim.drivers.length} drivers · tick {sim.ticks}</span>
            </div>
            <div className="control">
              <label className="switch"><input type="checkbox" checked={sim.autopilot}
                onChange={(e) => simulator.setAutopilot(e.target.checked)} /> Autopilot (drive, start, complete)</label>
            </div>
            <div className="row gap">
              <button className="btn" onClick={() => simulator.spawn(5, 2)}>+5 cars, +2 bikes</button>
              <button className="btn" onClick={() => void simulator.clear()}>Remove fleet</button>
            </div>
            {sim.lastError && <p className="error small">Simulator: {sim.lastError}</p>}
            <hr />
            <div className="row gap">
              <select className="select" value={spikeAt} onChange={(e) => setSpikeAt(e.target.value)}>
                {PLACES.map((p) => <option key={p.name}>{p.name}</option>)}
              </select>
              <button className="btn btn-primary" onClick={spike}>Demand spike ×12</button>
            </div>
            {spikeMsg && <p className="muted small">{spikeMsg}</p>}
          </Card>

          <Card title="Surge zones">
            {!typeZones.length ? <p className="muted small">No activity yet.</p> : (
              <table className="table">
                <thead><tr><th>Zone</th><th className="num">Demand</th><th className="num">Supply</th><th className="num">Surge</th></tr></thead>
                <tbody>
                  {typeZones.slice(0, 8).map((z) => (
                    <tr key={z.zone}>
                      <td><span className="swatch" style={{ background: surgeColor(z.surgeMultiplier) }} />{z.geohash}</td>
                      <td className="num">{z.demand}</td><td className="num">{z.supply}</td>
                      <td className="num"><strong>{z.surgeMultiplier.toFixed(1)}×</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </aside>
      </div>

      <div className="ops-tables">
        <Card title="Recent trips">
          <table className="table">
            <thead><tr><th>Trip</th><th>Type</th><th>From → To</th><th>Driver</th><th className="num">Fare</th><th>Status</th></tr></thead>
            <tbody>
              {recent.map((t) => (
                <tr key={t.id}>
                  <td className="mono">{t.id.slice(0, 8)}</td>
                  <td>{t.type === 'DELIVERY' ? 'Delivery' : 'Ride'}</td>
                  <td>{placeName(t.pickup)} → {placeName(t.dropoff)}</td>
                  <td>{t.driverId ?? <span className="muted">—</span>}</td>
                  <td className="num">{fmtMoney(t.fare.totalFare, t.fare.currency)}
                    {t.fare.surgeMultiplier > 1 && <span className="muted small"> {t.fare.surgeMultiplier.toFixed(1)}×</span>}
                    {t.fare.estimated && <span className="muted small"> est.</span>}</td>
                  <td><TripStatusPill status={t.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Drivers">
          <table className="table">
            <thead><tr><th>Driver</th><th>Vehicle</th><th className="num">Rating</th><th>Status</th></tr></thead>
            <tbody>
              {drivers?.filter((d) => d.status !== 'OFFLINE').slice(0, 14).map((d) => (
                <tr key={d.driverId}>
                  <td className="mono">{d.driverId}</td>
                  <td>{d.vehicleType === 'BIKE' ? 'Bike' : 'Car'}</td>
                  <td className="num">{d.rating.toFixed(1)}</td>
                  <td><DriverStatusPill status={d.status} stale={d.stale} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: number | string; sub: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      <div className="muted small">{sub}</div>
    </div>
  );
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
    <span className="pill" title={`failure rate ${rate} · ${state.failedCalls}/${state.bufferedCalls} failed · ${state.notPermittedCalls} rejected while open`}>
      <span className="pill-dot" style={{ background: s.color }}>{s.glyph}</span>{s.label}
      <span className="muted small">&nbsp;{rate} fail · {state.notPermittedCalls} short-circuited</span>
    </span>
  );
}
