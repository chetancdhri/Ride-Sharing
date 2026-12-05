import { useEffect, useState } from 'react';
import { Marker, Polyline, Tooltip } from 'react-leaflet';
import { api, type GeoPoint, type VehicleType } from '../api';
import { FitTo, MapBase, MapClick } from '../components/MapBase';
import { driverColor, driverIcon, pinIcon } from '../components/icons';
import { Card, DriverStatusPill, Segmented, TripStatusPill } from '../components/ui';
import { CITY_CENTER, fmtKm, fmtMoney, haversineKm } from '../geo';
import { useLocalStorage, usePoll } from '../hooks';
import { useSimulator } from '../sim/simulator';
import { placeName } from './RiderPage';

export default function DriverPage() {
  const sim = useSimulator();
  const [selected, setSelected] = useLocalStorage<string | null>('rideshare.driverId', () => null);
  const [newId, setNewId] = useState('');
  const [newType, setNewType] = useState<VehicleType>('CAR');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const { data: drivers } = usePoll(() => api.drivers(), 2000);
  const driver = drivers?.find((d) => d.driverId === selected);
  const isSim = selected ? sim.drivers.some((d) => d.id === selected) : false;

  const { data: trips } = usePoll(
    () => (selected ? api.trips({ driverId: selected, limit: 50 }) : Promise.resolve([])), 1500, [selected]);
  const current = trips?.find((t) => ['DRIVER_ASSIGNED', 'IN_PROGRESS'].includes(t.status));
  const completed = trips?.filter((t) => t.status === 'COMPLETED') ?? [];
  const earnings = completed.reduce((sum, t) => sum + t.fare.totalFare, 0);

  // A manual driver's "app" is this page: keep the heartbeat alive so they stay in the geo index.
  useEffect(() => {
    if (!driver || isSim) return;
    const id = setInterval(() => {
      void api.ping(driver.driverId, { lat: driver.latitude, lon: driver.longitude }, driver.vehicleType);
    }, 10_000);
    return () => clearInterval(id);
  }, [driver, isSim]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const create = () => run(async () => {
    const id = newId.trim() || `driver-${Math.random().toString(36).slice(2, 6)}`;
    await api.ping(id, CITY_CENTER, newType, 4.8);
    await api.setStatus(id, 'AVAILABLE');
    setSelected(id);
    setNewId('');
  });

  const moveTo = (p: GeoPoint) => {
    if (!driver || isSim) return;
    void run(() => api.ping(driver.driverId, p, driver.vehicleType));
  };

  const pos = driver ? { lat: driver.latitude, lon: driver.longitude } : null;
  const target = current?.status === 'IN_PROGRESS' ? current.dropoff : current?.pickup;

  return (
    <div className="split">
      <aside className="panel">
        <Card title="Driver">
          <select className="select" value={selected ?? ''} onChange={(e) => setSelected(e.target.value || null)}>
            <option value="">Choose a driver…</option>
            {drivers?.map((d) => (
              <option key={d.driverId} value={d.driverId}>
                {d.driverId} · {d.vehicleType === 'BIKE' ? 'bike' : 'car'} · {d.stale ? 'no signal' : d.status.toLowerCase()}
              </option>
            ))}
          </select>
          <div className="row gap new-driver">
            <input placeholder="New driver id (optional)" value={newId} onChange={(e) => setNewId(e.target.value)} />
            <Segmented value={newType} onChange={setNewType} options={[{ value: 'CAR', label: 'Car' }, { value: 'BIKE', label: 'Bike' }]} />
            <button className="btn" onClick={create} disabled={busy}>Go online</button>
          </div>
          {!driver && <p className="muted small">Pick a driver from the list or click one on the map, or put a new driver online.</p>}
        </Card>

        {driver && (
          <Card title={driver.driverId} actions={<DriverStatusPill status={driver.status} stale={driver.stale} />}>
            <dl className="kv">
              <dt>Vehicle</dt><dd>{driver.vehicleType === 'BIKE' ? 'Bike (deliveries)' : 'Car (rides)'}</dd>
              <dt>Rating</dt><dd>★ {driver.rating.toFixed(1)}</dd>
              <dt>Earnings</dt><dd>{fmtMoney(earnings)} <span className="muted">from {completed.length} trips</span></dd>
              <dt>Controlled by</dt><dd>{isSim ? `Fleet simulator${sim.autopilot ? ' (autopilot)' : ''}` : 'You: click the map to move'}</dd>
            </dl>
            <div className="row gap">
              {driver.status === 'OFFLINE'
                ? <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.setStatus(driver.driverId, 'AVAILABLE'))}>Go online</button>
                : <button className="btn" disabled={busy || driver.status === 'BUSY'} title={driver.status === 'BUSY' ? 'Finish the current trip first' : ''}
                          onClick={() => run(() => api.setStatus(driver.driverId, 'OFFLINE'))}>Go offline</button>}
            </div>
          </Card>
        )}

        {driver && (
          <Card title="Current job" actions={current && <TripStatusPill status={current.status} />}>
            {!current ? (
              <p className="muted">{driver.status === 'AVAILABLE' && !driver.stale ? 'Waiting for a request…' : 'Go online to receive requests.'}</p>
            ) : (
              <>
                <dl className="kv">
                  <dt>Type</dt><dd>{current.type === 'DELIVERY' ? 'Food delivery' : 'Ride'} for {current.riderId}</dd>
                  <dt>{current.type === 'DELIVERY' ? 'Restaurant' : 'Pickup'}</dt><dd>{placeName(current.pickup)}</dd>
                  <dt>Drop-off</dt><dd>{placeName(current.dropoff)}</dd>
                  <dt>Fare</dt><dd>{fmtMoney(current.fare.totalFare, current.fare.currency)}
                    {current.fare.surgeMultiplier > 1 && <span className="muted"> · {current.fare.surgeMultiplier.toFixed(1)}× surge</span>}</dd>
                  {pos && target && <><dt>Distance</dt><dd>{fmtKm(haversineKm(pos, target))} to {current.status === 'IN_PROGRESS' ? 'drop-off' : 'pickup'}</dd></>}
                </dl>
                <div className="row gap">
                  {current.status === 'DRIVER_ASSIGNED' && <>
                    <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.tripAction(current.id, 'start'))}>
                      {current.type === 'DELIVERY' ? 'Picked up order' : 'Start trip'}</button>
                    <button className="btn" disabled={busy} onClick={() => run(() => api.tripAction(current.id, 'cancel'))}>Cancel</button>
                  </>}
                  {current.status === 'IN_PROGRESS' &&
                    <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.tripAction(current.id, 'complete'))}>
                      {current.type === 'DELIVERY' ? 'Delivered' : 'Complete trip'}</button>}
                </div>
              </>
            )}
            {error && <p className="error">{error}</p>}
          </Card>
        )}
      </aside>

      <MapBase className={driver && !isSim ? 'pickable' : ''}>
        <MapClick onClick={moveTo} />
        <FitTo frameKey={`${selected}-${current?.id ?? ''}`}
               points={[pos, current?.pickup, current?.dropoff].filter(Boolean) as GeoPoint[]} />
        {current && pos && target && (
          <Polyline positions={[[pos.lat, pos.lon], [target.lat, target.lon]]}
                    pathOptions={{ color: '#191919', weight: 3, dashArray: '6 8', opacity: 0.7 }} />
        )}
        {current && <Marker position={[current.pickup.lat, current.pickup.lon]} icon={pinIcon('A')}><Tooltip>Pickup</Tooltip></Marker>}
        {current && <Marker position={[current.dropoff.lat, current.dropoff.lon]} icon={pinIcon('B')}><Tooltip>Drop-off</Tooltip></Marker>}
        {!driver && drivers?.filter((d) => d.status !== 'OFFLINE').map((d) => (
          <Marker key={d.driverId} position={[d.latitude, d.longitude]}
                  icon={driverIcon(d.vehicleType, driverColor(d.status, d.stale))}
                  eventHandlers={{ click: () => setSelected(d.driverId) }}>
            <Tooltip>{d.driverId}: click to drive as this driver</Tooltip>
          </Marker>
        ))}
        {driver && pos && (
          <Marker position={[pos.lat, pos.lon]} icon={driverIcon(driver.vehicleType, driverColor(driver.status, driver.stale), true)}>
            <Tooltip permanent direction="top" offset={[0, -16]}>{driver.driverId}</Tooltip>
          </Marker>
        )}
      </MapBase>
    </div>
  );
}

