import { useEffect, useMemo, useState } from 'react';
import { Marker, Polyline, Tooltip } from 'react-leaflet';
import { api, type GeoPoint, type Quote, type Trip, type TripType, type VehicleType } from '../api';
import { FitTo, MapBase, MapClick } from '../components/MapBase';
import { driverIcon, pinIcon } from '../components/icons';
import { STATUS } from '../components/colors';
import { Card, Segmented, SurgeBadge, TripStatusPill, TripTimeline } from '../components/ui';
import { PLACES, fmtKm, fmtMoney, fmtPoint, haversineKm } from '../geo';
import { useLocalStorage, usePoll } from '../hooks';

type Field = 'pickup' | 'dropoff';

export default function RiderPage() {
  const [riderId] = useLocalStorage('rideshare.riderId', () => `rider-${Math.random().toString(36).slice(2, 8)}`);
  const [mode, setMode] = useState<TripType>('RIDE');
  const [pickup, setPickup] = useState<GeoPoint | null>(PLACES[0].point);
  const [dropoff, setDropoff] = useState<GeoPoint | null>(PLACES[2].point);
  const [editing, setEditing] = useState<Field>('dropoff');
  const [tripId, setTripId] = useLocalStorage<string | null>('rideshare.activeTrip', () => null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();

  const vehicleType: VehicleType = mode === 'DELIVERY' ? 'BIKE' : 'CAR';

  // Live quote: refreshed when inputs change and every 10s so surge stays current.
  useEffect(() => {
    if (!pickup || !dropoff || tripId) { setQuote(null); return; }
    let alive = true;
    const load = () => api.quote(vehicleType, pickup, dropoff)
      .then((q) => { if (alive) { setQuote(q); setQuoteError(undefined); } })
      .catch((e) => alive && setQuoteError(e.message));
    load();
    const id = setInterval(load, 10_000);
    return () => { alive = false; clearInterval(id); };
  }, [pickup, dropoff, vehicleType, tripId]);

  const { data: trip } = usePoll<Trip | null>(
    () => (tripId ? api.trip(tripId) : Promise.resolve(null)), 1000, [tripId]);
  const { data: driver } = usePoll(
    () => (trip?.driverId ? api.driver(trip.driverId) : Promise.resolve(null)), 1000, [trip?.driverId]);
  const { data: nearby } = usePoll(
    () => (pickup && !tripId ? api.nearby(pickup, 5, vehicleType) : Promise.resolve([])), 2000,
    [pickup?.lat, pickup?.lon, vehicleType, tripId]);
  const { data: history } = usePoll(() => api.trips({ riderId, limit: 5 }), 5000, [riderId]);

  const active = trip && !['COMPLETED', 'CANCELLED', 'NO_DRIVER_FOUND'].includes(trip.status);
  const shownPickup = trip?.pickup ?? pickup;
  const shownDropoff = trip?.dropoff ?? dropoff;

  const onMapClick = (p: GeoPoint) => {
    if (tripId) return;
    if (editing === 'pickup') { setPickup(p); setEditing('dropoff'); } else { setDropoff(p); }
  };

  const book = async () => {
    if (!pickup || !dropoff) return;
    setSubmitting(true);
    setError(undefined);
    try {
      const t = await api.requestTrip({ riderId, type: mode, vehicleType, pickup, dropoff });
      setTripId(t.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    if (!trip) return;
    try { await api.tripAction(trip.id, 'cancel'); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const driverPos = driver ? { lat: driver.latitude, lon: driver.longitude } : null;
  const driverTarget = trip?.status === 'IN_PROGRESS' ? trip.dropoff : trip?.pickup;
  const driverDistance = driverPos && driverTarget ? haversineKm(driverPos, driverTarget) : null;
  const frameKey = useMemo(() => `${tripId ?? 'none'}-${shownPickup?.lat}-${shownDropoff?.lat}`, [tripId, shownPickup, shownDropoff]);

  return (
    <div className="split">
      <aside className="panel">
        {!tripId ? (
          <Card>
            <Segmented value={mode} onChange={setMode} options={[
              { value: 'RIDE', label: 'Ride' },
              { value: 'DELIVERY', label: 'Food delivery' },
            ]} />
            <div className="fields">
              <LocationField label={mode === 'DELIVERY' ? 'Restaurant' : 'Pickup'} pin="A" value={pickup}
                             active={editing === 'pickup'} onFocus={() => setEditing('pickup')} onPick={setPickup} />
              <LocationField label={mode === 'DELIVERY' ? 'Deliver to' : 'Drop-off'} pin="B" value={dropoff}
                             active={editing === 'dropoff'} onFocus={() => setEditing('dropoff')} onPick={setDropoff} />
              <p className="hint">Click the map to set the {editing === 'pickup' ? (mode === 'DELIVERY' ? 'restaurant' : 'pickup') : 'destination'}.</p>
            </div>

            <div className="quote">
              {quote ? (
                <>
                  <div className="quote-row">
                    <div>
                      <div className="quote-vehicle">{mode === 'DELIVERY' ? 'Bike courier' : 'Car'}</div>
                      <div className="muted">{fmtKm(quote.distanceKm)} · ~{quote.durationMinutes} min</div>
                    </div>
                    <div className="quote-price">{fmtMoney(quote.totalFare, quote.currency)}</div>
                  </div>
                  <div className="quote-row">
                    <SurgeBadge multiplier={quote.surgeMultiplier} />
                    <span className="muted small">{nearby?.length ?? 0} {mode === 'DELIVERY' ? 'couriers' : 'cars'} within 5 km</span>
                  </div>
                </>
              ) : (
                <div className="muted">{quoteError ? `Couldn't get a price: ${quoteError}` : 'Choose pickup and destination for a price.'}</div>
              )}
            </div>
            <button className="btn btn-primary btn-block" disabled={!pickup || !dropoff || submitting} onClick={book}>
              {submitting ? 'Requesting…' : mode === 'DELIVERY' ? 'Place order' : `Request ${quote ? fmtMoney(quote.totalFare, quote.currency) : 'ride'}`}
            </button>
            {error && <p className="error">{error}</p>}
          </Card>
        ) : (
          <Card title={trip?.type === 'DELIVERY' ? 'Your order' : 'Your ride'}
                actions={trip && <TripStatusPill status={trip.status} />}>
            {!trip ? <p className="muted">Loading…</p> : (
              <>
                <TripTimeline status={trip.status} />
                <TripMessage trip={trip} driverDistance={driverDistance} />
                <dl className="kv">
                  <dt>Fare</dt>
                  <dd>
                    {fmtMoney(trip.fare.totalFare, trip.fare.currency)}{' '}
                    {trip.fare.surgeMultiplier > 1 && <span className="muted">({trip.fare.surgeMultiplier.toFixed(1)}× surge)</span>}
                    {trip.fare.estimated && <div className="warn-note">⚠ Pricing was unavailable, so this is an estimated fare.</div>}
                  </dd>
                  {trip.driverId && (<><dt>{trip.type === 'DELIVERY' ? 'Courier' : 'Driver'}</dt>
                    <dd>{trip.driverId}{driver && <span className="muted"> · ★ {driver.rating.toFixed(1)}</span>}</dd></>)}
                  <dt>From</dt><dd>{placeName(trip.pickup)}</dd>
                  <dt>To</dt><dd>{placeName(trip.dropoff)}</dd>
                </dl>
                <div className="row gap">
                  {active && trip.status !== 'IN_PROGRESS' && (
                    <button className="btn" onClick={cancel}>Cancel</button>
                  )}
                  {!active && (
                    <button className="btn btn-primary" onClick={() => setTripId(null)}>
                      {trip.status === 'COMPLETED' ? 'Book another' : 'Try again'}
                    </button>
                  )}
                </div>
                {error && <p className="error">{error}</p>}
              </>
            )}
          </Card>
        )}

        <Card title="Recent">
          {!history?.length ? <p className="muted small">No trips yet.</p> : (
            <ul className="list">
              {history.map((t) => (
                <li key={t.id} className="list-row" onClick={() => setTripId(t.id)}>
                  <div>
                    <div>{t.type === 'DELIVERY' ? 'Delivery' : 'Ride'} to {placeName(t.dropoff)}</div>
                    <div className="muted small">{new Date(t.createdAt).toLocaleTimeString()} · {fmtMoney(t.fare.totalFare, t.fare.currency)}</div>
                  </div>
                  <TripStatusPill status={t.status} />
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">Signed in as {riderId}</p>
        </Card>
      </aside>

      <MapBase className={tripId ? '' : 'pickable'}>
        <MapClick onClick={onMapClick} />
        <FitTo frameKey={frameKey} points={[shownPickup, shownDropoff].filter(Boolean) as GeoPoint[]} />
        {!tripId && nearby?.map((d) => (
          <Marker key={d.driverId} position={[d.latitude, d.longitude]} icon={driverIcon(d.vehicleType, STATUS.good)}>
            <Tooltip>{d.driverId} · {fmtKm(d.distanceKm)} away · ★ {d.rating.toFixed(1)}</Tooltip>
          </Marker>
        ))}
        {shownPickup && shownDropoff && (
          <Polyline positions={[[shownPickup.lat, shownPickup.lon], [shownDropoff.lat, shownDropoff.lon]]}
                    pathOptions={{ color: '#191919', weight: 3, dashArray: '6 8', opacity: 0.7 }} />
        )}
        {shownPickup && <Marker position={[shownPickup.lat, shownPickup.lon]} icon={pinIcon('A')}>
          <Tooltip>{mode === 'DELIVERY' || trip?.type === 'DELIVERY' ? 'Restaurant' : 'Pickup'} · {placeName(shownPickup)}</Tooltip></Marker>}
        {shownDropoff && <Marker position={[shownDropoff.lat, shownDropoff.lon]} icon={pinIcon('B')}>
          <Tooltip>Destination · {placeName(shownDropoff)}</Tooltip></Marker>}
        {active && driverPos && trip?.status !== 'REQUESTED' && driver && (
          <Marker position={[driverPos.lat, driverPos.lon]} icon={driverIcon(driver.vehicleType, STATUS.serious, true)} zIndexOffset={1000}>
            <Tooltip permanent direction="top" offset={[0, -16]}>{driver.driverId}</Tooltip>
          </Marker>
        )}
      </MapBase>
    </div>
  );
}

function TripMessage({ trip, driverDistance }: { trip: Trip; driverDistance: number | null }) {
  const who = trip.type === 'DELIVERY' ? 'Your courier' : 'Your driver';
  switch (trip.status) {
    case 'REQUESTED':
      return <p className="big-msg">Looking for the best {trip.type === 'DELIVERY' ? 'courier' : 'driver'} nearby…</p>;
    case 'DRIVER_ASSIGNED':
      return <p className="big-msg">
        {driverDistance !== null && driverDistance < 0.03 ? `${who} has arrived.` :
          `${who} is ${driverDistance !== null ? fmtKm(driverDistance) : ''} away · ETA ${trip.pickupEtaMinutes ?? '?'} min`}
      </p>;
    case 'IN_PROGRESS':
      return <p className="big-msg">{trip.type === 'DELIVERY' ? 'Order picked up. ' : 'On your way. '}
        {driverDistance !== null && `${fmtKm(driverDistance)} to go.`}</p>;
    case 'COMPLETED':
      return <p className="big-msg">{trip.type === 'DELIVERY' ? 'Delivered. Enjoy your meal!' : 'You have arrived.'}</p>;
    case 'CANCELLED':
      return <p className="big-msg">This trip was cancelled.</p>;
    case 'NO_DRIVER_FOUND':
      return <p className="big-msg">
        {trip.failureReason === 'LOCATION_SERVICE_UNAVAILABLE'
          ? 'Dispatch is having trouble right now. Please try again in a moment.'
          : 'All nearby drivers are busy. Please try again shortly.'}
      </p>;
  }
}

function LocationField({ label, pin, value, active, onFocus, onPick }: {
  label: string; pin: 'A' | 'B'; value: GeoPoint | null; active: boolean;
  onFocus: () => void; onPick: (p: GeoPoint) => void;
}) {
  return (
    <div className={`field ${active ? 'field-active' : ''}`} onClick={onFocus}>
      <span className={`field-pin pin-${pin}`}>{pin}</span>
      <div className="field-body">
        <label>{label}</label>
        <select value={PLACES.find((p) => value && p.point.lat === value.lat && p.point.lon === value.lon)?.name ?? ''}
                onChange={(e) => { const p = PLACES.find((x) => x.name === e.target.value); if (p) onPick(p.point); }}>
          <option value="" disabled>{value ? `Pinned: ${fmtPoint(value)}` : 'Choose a place or click the map'}</option>
          {PLACES.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
      </div>
    </div>
  );
}

export function placeName(p: GeoPoint) {
  const near = PLACES.find((x) => haversineKm(x.point, p) < 0.3);
  return near ? near.name : fmtPoint(p);
}
