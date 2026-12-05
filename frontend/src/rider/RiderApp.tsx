import { useEffect, useMemo, useRef, useState } from 'react';
import { Marker, Tooltip } from 'react-leaflet';
import { ApiError, api, type GeoPoint, type NearbyDriver, type PaymentMethod, type Quote, type Trip, type VehicleType } from '../shared/api';
import { FitTo, MapBase, MapClick } from '../shared/MapBase';
import { driverIcon, stopIcon } from '../shared/icons';
import { STATUS } from '../shared/colors';
import { MAX_TRIP_KM, etaMinutes, fmtDate, fmtKm, fmtMoney, fmtTime, haversineKm, inIndia, placeName } from '../shared/geo';
import { PlaceSearch, describe } from '../shared/places';
import { useLocalStorage, usePoll } from '../shared/hooks';
import { signOut, useSession } from '../shared/auth';
import { useOtpLogin } from '../shared/login';
import { MovingMarker, RouteLine, currentPosition, useRoute } from '../shared/route';
import { NumberPlate, VEHICLES, VehicleArt, vehicle } from '../shared/vehicles';

type Field = 'pickup' | 'drop';
const TERMINAL = ['COMPLETED', 'CANCELLED', 'NO_DRIVER_FOUND'];
const LOCATING = 'Locating address…';

interface Traveller { id: string; name: string; phone: string }

export default function RiderApp() {
  const session = useSession();
  const me: Traveller | null = session && {
    id: session.subject, name: session.name || 'Traveller', phone: session.phone ?? session.subject.replace(/^rider-/, ''),
  };
  return me ? <Booking me={me} onSignOut={signOut} /> : <SignIn />;
}

function SignIn() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const login = useOtpLogin('RIDER');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return login.setError('Please enter your name.');
    if (!login.sent) void login.sendCode(phone);
    else void login.verify(phone, code, name.trim());
  };
  return (
    <div className="r-app">
      <header className="r-top">
        <div className="r-brand"><span className="r-logo">S</span>Safar</div>
        <div className="r-city">📍 India</div>
        <a className="r-link" href="/driver/">Drive with Safar →</a>
      </header>
      <div className="r-signin">
        <div className="r-scene" aria-hidden>
          <span className="r-orb r-orb-1" /><span className="r-orb r-orb-2" />
          <div className="r-float r-float-1"><VehicleArt type="AUTO" size={86} /></div>
          <div className="r-float r-float-2"><VehicleArt type="BIKE" size={70} /></div>
          <div className="r-float r-float-3"><VehicleArt type="CAB" size={78} /></div>
          <svg className="r-road" viewBox="0 0 800 400" preserveAspectRatio="none">
            <path d="M-20 330 C 180 250, 300 380, 480 290 S 760 180, 840 240" />
          </svg>
        </div>
        <form className="r-card r-signin-card" onSubmit={submit}>
          <h1 className="r-title">Bike, Auto or Cab.<br /><span className="grad-text">Book in seconds.</span></h1>
          <p className="muted">Sign in with your mobile number to book rides anywhere in India.</p>
          <label className="r-field">Your name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Priya Sharma"
                   autoFocus disabled={!!login.sent} />
          </label>
          <label className="r-field">Mobile number
            <div className="r-phone"><span>+91</span>
              <input inputMode="numeric" maxLength={10} value={phone} placeholder="98450 12345" disabled={!!login.sent}
                     onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} />
            </div>
          </label>
          {login.sent && (
            <>
              <label className="r-field">6-digit code sent to +91 {phone}
                <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus
                       placeholder="••••••" onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              </label>
              {login.sent.devOtp && (
                <p className="r-note">Demo mode (no SMS gateway): your code is <b>{login.sent.devOtp}</b></p>
              )}
            </>
          )}
          {login.error && <p className="error">{login.error}</p>}
          <button className="r-book btn-glow" disabled={login.busy}>
            {login.busy ? 'Please wait…' : login.sent ? 'Verify and sign in' : 'Send code'}
          </button>
          {login.sent
            ? <button type="button" className="r-link-btn" onClick={() => { setCode(''); login.changeNumber(); }}>Change number</button>
            : <p className="r-note">Your ride history is saved to this number.</p>}
        </form>
      </div>
    </div>
  );
}

function Booking({ me, onSignOut }: { me: Traveller; onSignOut: () => void }) {
  const riderId = me.id;
  // Pickup starts where the traveller last was (or their GPS location, if they already allowed it).
  const [pickup, setPickup] = useLocalStorage<GeoPoint | null>('safar.pickup', () => null);
  const [drop, setDrop] = useState<GeoPoint | null>(null);
  const [editing, setEditing] = useState<Field>(pickup ? 'drop' : 'pickup');
  const [selected, setSelected] = useLocalStorage<VehicleType>('safar.vehicle', () => 'AUTO');
  const [payment, setPayment] = useLocalStorage<PaymentMethod>('safar.payment', () => 'UPI');
  // Per account, so signing in with another number never shows (or polls) someone else's ride.
  const [tripId, setTripId] = useLocalStorage<string | null>(`safar.activeTrip.${me.id}`, () => null);
  const [quotes, setQuotes] = useState<Partial<Record<VehicleType, Quote>>>({});
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState<string>();
  const [locating, setLocating] = useState(false);

  const useMyLocation = async () => {
    setLocating(true);
    setError(undefined);
    try { setPickup(await describe(await currentPosition())); setEditing('drop'); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLocating(false); }
  };

  // Already allowed location before? Start the pickup at the traveller's current position, like ride apps do.
  useEffect(() => {
    navigator.permissions?.query({ name: 'geolocation' as PermissionName })
      .then((s) => { if (s.state === 'granted') void useMyLocation(); })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setStop = (field: Field, p: GeoPoint) => {
    setError(undefined);
    if (!inIndia(p)) { setError('Safar rides are available within India only.'); return; }
    const other = field === 'pickup' ? drop : pickup;
    const far = other && haversineKm(other, p) > MAX_TRIP_KM;
    if (field === 'pickup') {
      setPickup(p);
      if (far) setDrop(null); // a drop in another city no longer makes sense
      if (!drop || far) setEditing('drop');
    } else if (far) {
      setError(`That's ${Math.round(haversineKm(other!, p))} km from your pickup. Rides go up to ${MAX_TRIP_KM} km.`);
    } else setDrop(p);
  };

  // Fares for every category at once, refreshed so peak pricing stays current.
  useEffect(() => {
    setQuotes({}); // never show the fare of the previous pickup/drop
    if (!pickup || !drop || tripId) return;
    let alive = true;
    const load = async () => {
      let problem: string | undefined;
      const entries = await Promise.all(VEHICLES.map(async (v) =>
        [v.type, await api.quote(v.type, pickup, drop).catch((e) => { problem = e instanceof Error ? e.message : String(e); return undefined; })] as const));
      if (alive && entries.every(([, q]) => !q) && problem) setError(problem);
      if (alive) setQuotes(Object.fromEntries(entries.filter(([, q]) => q)));
    };
    load();
    const id = setInterval(load, 10_000);
    return () => { alive = false; clearInterval(id); };
  }, [pickup, drop, tripId]);

  const askedFleet = useRef<string>();
  const { data: nearby } = usePoll(async () => {
    if (tripId || !pickup) return {} as Record<VehicleType, NearbyDriver[]>;
    const entries = await Promise.all(VEHICLES.map(async (v) =>
      [v.type, await api.nearby(pickup, 5, v.type, 15).catch(() => [])] as const));
    // Demo: if nobody drives near this pickup yet, the fleet simulator brings a few drivers here.
    const key = `${pickup.lat.toFixed(3)},${pickup.lon.toFixed(3)}`;
    if (entries.every(([, list]) => list.length === 0) && askedFleet.current !== key) {
      askedFleet.current = key;
      void api.bringDrivers(pickup);
    }
    return Object.fromEntries(entries) as Record<VehicleType, NearbyDriver[]>;
  }, 3000, [pickup?.lat, pickup?.lon, tripId]);

  const { data: trip } = usePoll<Trip | null>(async () => {
    if (!tripId) return null;
    try {
      return await api.trip(tripId);
    } catch (e) {
      // The saved ride is gone (data reset) or isn't this account's: back to booking instead of a stuck screen.
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setTripId(null);
      throw e;
    }
  }, 1000, [tripId]);
  const { data: driver } = usePoll(() => (trip?.driverId ? api.driver(trip.driverId) : Promise.resolve(null)), 1500, [trip?.driverId]);
  const { data: history } = usePoll(() => api.trips({ riderId, limit: 6 }), 5000, [riderId, trip?.status]);

  // A tap or a dragged pin keeps the exact point and gets the address there.
  const onMap = async (p: GeoPoint, field: Field = editing) => {
    if (tripId) return;
    setStop(field, { ...p, label: LOCATING });
    setStop(field, await describe(p));
  };

  const locatingStop = [pickup, drop].some((p) => p?.label === LOCATING);
  const book = async () => {
    if (!pickup || !drop || locatingStop) return;
    setBooking(true);
    setError(undefined);
    try {
      const t = await api.requestTrip({ riderId, vehicleType: selected, pickup, dropoff: drop, paymentMethod: payment });
      setTripId(t.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBooking(false);
    }
  };

  const cancel = async () => {
    if (!trip) return;
    try { await api.tripAction(trip.id, 'cancel'); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const active = trip && !TERMINAL.includes(trip.status);
  const shownPickup = trip?.pickup ?? pickup;
  const shownDrop = trip ? trip.dropoff : drop;
  const driverPos = driver ? { lat: driver.latitude, lon: driver.longitude } : null;
  const frameKey = useMemo(() => `${tripId}-${shownPickup?.lat},${shownPickup?.lon}-${shownDrop?.lat},${shownDrop?.lon}`,
    [tripId, shownPickup, shownDrop]);
  const selectedQuote = quotes[selected];

  // Road routes: the planned ride, and while a driver is on the way, the live leg still ahead of them.
  const driverLeg = active && trip.status !== 'REQUESTED' && driverPos;
  const legTarget = trip?.status === 'IN_PROGRESS' ? trip.dropoff : trip?.pickup;
  const ride = useRoute(shownPickup, shownDrop);
  const leg = useRoute(driverLeg ? driverPos : null, driverLeg ? legTarget : null);

  return (
    <div className="r-app">
      <header className="r-top">
        <div className="r-brand"><span className="r-logo">S</span>Safar</div>
        <div className="r-city">📍 {shownPickup?.city ?? 'India'}</div>
        <a className="r-link" href="/driver/">Drive with Safar →</a>
        <button className="r-user" title="Sign out" onClick={() => { setTripId(null); onSignOut(); }}>
          <span className="r-user-avatar">{me.name.slice(0, 1).toUpperCase()}</span>{me.name.split(' ')[0]}
        </button>
      </header>

      <div className="r-body">
        <aside className="r-panel">
          {!tripId ? (
            <section className="r-card">
              <h1 className="r-title">Where <span className="grad-text">to?</span></h1>
              <div className="r-route">
                <Stop kind="pickup" label="Pickup" value={pickup} active={editing === 'pickup'} near={pickup}
                      placeholder="Search pickup: area, street, landmark"
                      onFocus={() => setEditing('pickup')} onPick={(p) => setStop('pickup', p)}
                      extra={<button className="r-locate" onClick={useMyLocation} disabled={locating}>
                        ◎ {locating ? 'Finding you…' : 'Use my current location'}</button>} />
                <div className="r-route-line" />
                <Stop kind="drop" label="Drop" value={drop} active={editing === 'drop'} near={pickup}
                      placeholder="Where to? Search any place in India"
                      onFocus={() => setEditing('drop')} onPick={(p) => setStop('drop', p)} />
              </div>
              {!pickup && (
                <button className="r-locate" onClick={useMyLocation} disabled={locating}>
                  ◎ {locating ? 'Finding you…' : 'Use my current location'}
                </button>
              )}
              <p className="r-hint">
                Search, or tap the map to set your {editing === 'pickup' ? 'pickup point' : 'drop location'}. Drag a pin to place it exactly.
              </p>

              {pickup && drop && (
                <>
                  <ul className="r-options stagger">
                    {VEHICLES.map((v) => {
                      const q = quotes[v.type];
                      const near = nearby?.[v.type] ?? [];
                      const eta = near.length ? etaMinutes(near[0].distanceKm) : null;
                      return (
                        <li key={v.type} className={`r-option ${selected === v.type ? 'on' : ''} ${eta === null ? 'none' : ''}`}
                            onClick={() => setSelected(v.type)}>
                          <VehicleArt type={v.type} size={54} />
                          <div className="r-option-main">
                            <div className="r-option-name">{v.name} <span className="r-seats">👤 {v.seats}</span></div>
                            <div className="r-option-sub">{eta === null ? 'No drivers nearby' : `${eta} min away · ${v.tagline}`}</div>
                          </div>
                          <div className="r-option-price">
                            {q ? fmtMoney(q.totalFare) : '…'}
                            {q && q.surgeMultiplier > 1 && <span className="r-peak" title="High demand right now">⚡ Peak {q.surgeMultiplier.toFixed(1)}×</span>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="r-pay">
                    <span>Pay by</span>
                    {(['UPI', 'CASH'] as PaymentMethod[]).map((m) => (
                      <button key={m} className={payment === m ? 'on' : ''} onClick={() => setPayment(m)}>
                        {m === 'UPI' ? '📱 UPI' : '💵 Cash'}
                      </button>
                    ))}
                  </div>
                  <button className="r-book btn-glow" disabled={booking || !selectedQuote || locatingStop} onClick={book}>
                    {booking ? 'Booking…' : `Book ${vehicle(selected).name}${selectedQuote ? ` · ${fmtMoney(selectedQuote.totalFare)}` : ''}`}
                  </button>
                  {selectedQuote && <p className="r-note">Includes taxes. {selectedQuote.distanceKm.toFixed(1)} km{selectedQuote.routeSource === 'road' ? ' by road' : ''} · about {selectedQuote.durationMinutes} min ride.</p>}
                </>
              )}
              {error && <p className="error">{error}</p>}
            </section>
          ) : (
            <section className="r-card">
              {!trip ? <p className="muted">Loading your ride…</p> : (
                <RideStatus trip={trip} driver={driver ?? null} driverPos={driverPos} roadKm={leg.aheadKm}
                            onCancel={cancel} onDone={() => setTripId(null)} />
              )}
              {error && <p className="error">{error}</p>}
            </section>
          )}

          <section className="r-card">
            <h2 className="r-h2">Your rides</h2>
            {!history?.length ? <p className="muted small">Your rides will show up here.</p> : (
              <ul className="r-history stagger">
                {history.map((t) => (
                  <li key={t.id} onClick={() => setTripId(t.id)}>
                    <VehicleArt type={t.vehicleType} size={36} />
                    <div className="r-h-main">
                      <div>{placeName(t.dropoff)}</div>
                      <div className="muted small">{fmtDate(t.createdAt)}, {fmtTime(t.createdAt)} · {vehicle(t.vehicleType).name}</div>
                    </div>
                    <div className="r-h-right">
                      <div>{fmtMoney(t.fare.totalFare)}</div>
                      <div className={`small r-h-status s-${t.status}`}>{statusWord(t.status)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>

        <div className={`r-map ${tripId ? '' : 'pickable'}`}>
          <MapBase className={tripId ? '' : 'pickable'}>
            <MapClick onClick={(p) => void onMap(p)} />
            <FitTo frameKey={frameKey} points={[shownPickup, shownDrop].filter(Boolean) as GeoPoint[]} />
            {!tripId && nearby?.[selected]?.map((d) => (
              <MovingMarker key={`${selected}-${d.driverId}`} position={[d.latitude, d.longitude]} duration={2800}
                            icon={driverIcon(selected, STATUS.good)}>
                <Tooltip>{vehicle(selected).name} · {fmtKm(d.distanceKm)} away</Tooltip>
              </MovingMarker>
            ))}
            {shownDrop && trip?.status !== 'IN_PROGRESS' && (
              <RouteLine points={ride.route?.points} estimated={ride.route?.source !== 'road'}
                         color={driverLeg ? '#8a8fb0' : '#ff6a5e'} weight={driverLeg ? 4 : 5} />
            )}
            {driverLeg && <RouteLine points={leg.ahead} estimated={leg.route?.source !== 'road'}
                                     color={trip.status === 'IN_PROGRESS' ? '#ff6a5e' : '#2fe39a'} />}
            {shownPickup && <Pin point={shownPickup} kind="pickup" draggable={!tripId} onMove={(p) => void onMap(p, 'pickup')} />}
            {shownDrop && <Pin point={shownDrop} kind="drop" draggable={!tripId} onMove={(p) => void onMap(p, 'drop')} />}
            {active && trip.status !== 'REQUESTED' && driver && driverPos && (
              <MovingMarker key={driver.driverId} position={[driverPos.lat, driverPos.lon]} duration={1400} zIndexOffset={1000}
                            icon={driverIcon(driver.vehicleType, '#8c5cff', true)}>
                <Tooltip>{driver.name ?? driver.driverId} · {driver.vehicleNumber}</Tooltip>
              </MovingMarker>
            )}
          </MapBase>
        </div>
      </div>
    </div>
  );
}

function RideStatus({ trip, driver, driverPos, roadKm, onCancel, onDone }: {
  trip: Trip; driver: import('../shared/api').DriverView | null; driverPos: GeoPoint | null;
  /** Road distance still ahead of the driver to the current target (pickup, or drop on the ride). */
  roadKm?: number; onCancel: () => void; onDone: () => void;
}) {
  const v = vehicle(trip.vehicleType);
  const straight = (to: GeoPoint) => (driverPos ? haversineKm(driverPos, to) : null);
  const toPickup = trip.status === 'DRIVER_ASSIGNED' && roadKm !== undefined ? roadKm : straight(trip.pickup);
  const toDrop = trip.status === 'IN_PROGRESS' && roadKm !== undefined ? roadKm : straight(trip.dropoff);
  const pay = trip.paymentMethod === 'UPI' ? 'UPI' : 'cash';

  if (trip.status === 'REQUESTED') {
    return (
      <div className="r-status">
        <div className="r-searching"><span /><span /><span /></div>
        <h2 className="r-big">Finding your {v.name}…</h2>
        <p className="muted">{trip.offer
          ? trip.offer.attempt > 1
            ? `The first ${v.driverNoun.toLowerCase()} couldn't take it. Asking another one nearby…`
            : `Your request is with a nearby ${v.driverNoun.toLowerCase()}. Waiting for them to accept…`
          : `Connecting you to the nearest ${v.driverNoun.toLowerCase()}.`}</p>
        <button className="r-secondary" onClick={onCancel}>Cancel ride</button>
      </div>
    );
  }
  if (trip.status === 'NO_DRIVER_FOUND') {
    return (
      <div className="r-status">
        <h2 className="r-big">No {v.name} available right now</h2>
        <p className="muted">{trip.failureReason === 'LOCATION_SERVICE_UNAVAILABLE' || trip.failureReason === 'MATCH_TIMEOUT'
          ? 'We are having trouble reaching drivers. Please try again in a moment.'
          : 'All drivers nearby are busy. Try again, or pick another ride type.'}</p>
        <button className="r-book" onClick={onDone}>Try again</button>
      </div>
    );
  }
  if (trip.status === 'CANCELLED') {
    return (
      <div className="r-status">
        <h2 className="r-big">Ride cancelled</h2>
        <p className="muted">{trip.failureReason === 'RIDER_NO_SHOW'
          ? 'Your driver waited at the pickup point but could not find you.'
          : 'No cancellation fee was charged.'}</p>
        <button className="r-book" onClick={onDone}>Book a ride</button>
      </div>
    );
  }
  if (trip.status === 'COMPLETED') {
    return (
      <div className="r-status">
        <div className="r-done">✓</div>
        <h2 className="r-big">You have reached {placeName(trip.dropoff)}</h2>
        <div className="r-paybox">
          <span>{trip.paymentMethod === 'UPI' ? 'Pay via UPI' : 'Pay in cash'}</span>
          <strong>{fmtMoney(trip.fare.totalFare)}</strong>
        </div>
        {driver && <p className="muted small">Ride with {driver.name ?? driver.driverId} · {driver.vehicleNumber}</p>}
        <RateDriver trip={trip} name={driver?.name ?? 'your driver'} />
        <button className="r-book" onClick={onDone}>Book another ride</button>
      </div>
    );
  }

  const arrived = trip.status === 'DRIVER_ASSIGNED' && (straight(trip.pickup) ?? 1) < 0.03;
  return (
    <div className="r-status">
      <h2 className="r-big">
        {trip.status === 'IN_PROGRESS'
          ? `On the way to ${placeName(trip.dropoff)}`
          : arrived ? `Your ${v.name} has arrived` : `${v.name} arriving in ${toPickup !== null ? etaMinutes(toPickup) : trip.pickupEtaMinutes ?? '?'} min`}
      </h2>
      <p className="muted small">
        {trip.status === 'IN_PROGRESS'
          ? `${toDrop !== null ? fmtKm(toDrop) : ''} to go · Pay ${fmtMoney(trip.fare.totalFare)} by ${pay} at drop`
          : arrived ? 'Meet your driver at the pickup point.' : `${toPickup !== null ? fmtKm(toPickup) : ''} away`}
      </p>

      {trip.status === 'DRIVER_ASSIGNED' && trip.otp && (
        <div className="r-otp">
          <span>Share OTP with driver</span>
          <div className="r-otp-digits">{trip.otp.split('').map((d, i) => <b key={i}>{d}</b>)}</div>
        </div>
      )}

      {driver && (
        <div className="r-driver">
          <div className="r-avatar">{(driver.name ?? 'D').slice(0, 1)}</div>
          <div className="r-driver-main">
            <div className="r-driver-name">{driver.name ?? driver.driverId} <span className="r-star">★ {driver.rating.toFixed(1)}</span></div>
            <div className="muted small">{v.name}</div>
          </div>
          <NumberPlate number={driver.vehicleNumber} />
        </div>
      )}

      <dl className="r-kv">
        <dt>Fare</dt>
        <dd>{fmtMoney(trip.fare.totalFare)} · {trip.paymentMethod === 'UPI' ? 'UPI' : 'Cash'}
          {trip.fare.surgeMultiplier > 1 && <span className="muted"> (peak {trip.fare.surgeMultiplier.toFixed(1)}×)</span>}
          {trip.fare.estimated && <div className="r-warn">Estimated fare: live pricing was unavailable.</div>}
        </dd>
        <dt>Pickup</dt><dd>{placeName(trip.pickup)}</dd>
        <dt>Drop</dt><dd>{placeName(trip.dropoff)}</dd>
      </dl>
      {trip.status === 'DRIVER_ASSIGNED' && <button className="r-secondary" onClick={onCancel}>Cancel ride</button>}
      {trip.status === 'IN_PROGRESS' && <p className="r-safety">🛡️ Share ride details with family · SOS 112</p>}
    </div>
  );
}

function RateDriver({ trip, name }: { trip: Trip; name: string }) {
  const [stars, setStars] = useState<number | null>(trip.rating);
  const [hover, setHover] = useState(0);
  const [error, setError] = useState<string>();
  useEffect(() => { if (trip.rating) setStars(trip.rating); }, [trip.rating]);
  const rate = async (n: number) => {
    setStars(n);
    setError(undefined);
    try { await api.rateTrip(trip.id, n); } catch (e) { setStars(null); setError(e instanceof Error ? e.message : String(e)); }
  };
  const shown = hover || stars || 0;
  return (
    <div className="r-rate">
      <div className="small">{stars ? `You rated ${name}` : `How was your ride with ${name}?`}</div>
      <div className="r-stars" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} aria-label={`${n} star${n > 1 ? 's' : ''}`} disabled={!!stars}
                  className={n <= shown ? 'on' : ''} onMouseEnter={() => !stars && setHover(n)} onClick={() => rate(n)}>★</button>
        ))}
      </div>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}

function Stop({ kind, label, value, active, near, placeholder, onFocus, onPick, extra }: {
  kind: 'pickup' | 'drop'; label: string; value: GeoPoint | null; active: boolean; near: GeoPoint | null;
  placeholder: string; onFocus: () => void; onPick: (p: GeoPoint) => void; extra?: React.ReactNode;
}) {
  return (
    <div className={`r-stop ${active ? 'on' : ''}`} onClick={onFocus}>
      <span className={`r-stop-dot ${kind}`} />
      <div className="r-stop-body">
        <label>{label}</label>
        <PlaceSearch value={value} near={near} placeholder={placeholder} onFocus={onFocus} onPick={onPick} extra={extra} />
      </div>
    </div>
  );
}

/** Pickup / drop pin at the exact point, draggable while planning the ride. */
function Pin({ point, kind, draggable, onMove }: {
  point: GeoPoint; kind: 'pickup' | 'drop'; draggable: boolean; onMove: (p: GeoPoint) => void;
}) {
  return (
    <Marker position={[point.lat, point.lon]} icon={stopIcon(kind)} draggable={draggable} autoPan
            eventHandlers={{ dragend: (e) => { const ll = e.target.getLatLng(); onMove({ lat: ll.lat, lon: ll.lng }); } }}>
      <Tooltip direction="top" permanent className="stop-label">{shortName(point)}</Tooltip>
    </Marker>
  );
}

const shortName = (p: GeoPoint) => {
  const n = placeName(p);
  return n.length > 28 ? `${n.slice(0, 26)}…` : n;
};

function statusWord(s: Trip['status']) {
  return { REQUESTED: 'Searching', DRIVER_ASSIGNED: 'Driver coming', IN_PROGRESS: 'On ride', COMPLETED: 'Completed',
    CANCELLED: 'Cancelled', NO_DRIVER_FOUND: 'No driver' }[s];
}
