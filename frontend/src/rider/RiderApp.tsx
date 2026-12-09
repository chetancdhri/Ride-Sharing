import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Marker, Tooltip } from 'react-leaflet';
import { ApiError, api, type GeoPoint, type NearbyDriver, type PaymentMethod, type Quote, type Trip, type VehicleType } from '../shared/api';
import { FitTo, MapBase, MapClick } from '../shared/MapBase';
import { driverIcon, stopIcon } from '../shared/icons';
import { STATUS } from '../shared/colors';
import { MAX_TRIP_KM, etaMinutes, fmtDate, fmtKm, fmtMoney, fmtTime, haversineKm, inIndia, placeName } from '../shared/geo';
import { PlaceSearch, describe } from '../shared/places';
import { useLocalStorage, usePoll } from '../shared/hooks';
import { useSession } from '../shared/auth';
import { logOut } from '../shared/api';
import { AccountPanel, LegalLinks, TermsCheck } from '../shared/privacy';
import { useOtpLogin } from '../shared/login';
import { Connector, MovingMarker, RouteLine, currentPosition, useRoute } from '../shared/route';
import { FollowFrame, VehicleMarker } from '../shared/nav';
import { NumberPlate, VEHICLES, VehicleArt, vehicle } from '../shared/vehicles';
import { Icon, Logo, type IconName } from '../shared/Icon';
import { TripStatusPill } from '../shared/ui';
import { appUrl } from '../shared/demoMode';

type Field = 'pickup' | 'drop';
const TERMINAL = ['COMPLETED', 'CANCELLED', 'NO_DRIVER_FOUND'];
const LOCATING = 'Locating address…';

interface Traveller { id: string; name: string; phone: string }

export default function RiderApp() {
  const session = useSession();
  const me: Traveller | null = session && {
    id: session.subject, name: session.name || 'Traveller', phone: session.phone ?? session.subject.replace(/^rider-/, ''),
  };
  return me ? <Booking me={me} onSignOut={() => void logOut()} /> : <SignIn />;
}

/** How often the rider's map asks where the driver is. */
const DRIVER_POLL_MS = 1500;

function SignIn() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [agreed, setAgreed] = useState(false);
  const login = useOtpLogin('RIDER');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return login.setError('Please enter your name.');
    if (!login.sent) void login.sendCode(phone);
    else void login.verify(phone, code, name.trim(), agreed);
  };
  return (
    <div className="r-app">
      <header className="r-top">
        <Brand />
        <div className="r-top-spacer" />
        <a className="btn btn-ghost" href={appUrl('driver/')}>Drive with Safar<Icon name="arrowRight" size={16} /></a>
      </header>
      <div className="r-signin">
        <form className="r-signin-form" onSubmit={submit}>
          <div>
            <h1 className="r-title">Sign in to book a ride</h1>
            <p className="muted">Use your mobile number. We will send you a one-time code.</p>
          </div>
          <label className="field">Your name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Priya Sharma"
                   autoFocus disabled={!!login.sent} autoComplete="name" />
          </label>
          <label className="field">Mobile number
            <div className="input-group"><span>+91</span>
              <input inputMode="numeric" maxLength={10} value={phone} placeholder="98450 12345" disabled={!!login.sent}
                     autoComplete="tel-national" onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} />
            </div>
          </label>
          {login.sent && (
            <>
              <label className="field">6-digit code sent to +91 {phone}
                <input className="input-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus
                       placeholder="000000" onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              </label>
              {login.sent.devOtp && (
                <p className="notice notice-warn">Demo mode (no SMS gateway). Your code is <b>{login.sent.devOtp}</b></p>
              )}
            </>
          )}
          {login.sent && <TermsCheck checked={agreed} onChange={setAgreed} />}
          {login.error && <p className="error"><Icon name="alert" size={16} />{login.error}</p>}
          <button className="btn btn-primary btn-lg btn-block" disabled={login.busy || (!!login.sent && !agreed)}>
            {login.busy ? 'Please wait…' : login.sent ? 'Verify and sign in' : 'Send code'}
          </button>
          {login.sent ? (
            <div className="r-signin-links">
              <button type="button" className="btn-link" onClick={() => { setCode(''); login.changeNumber(); }}>Change number</button>
              <button type="button" className="btn-link" disabled={login.resendIn > 0 || login.busy}
                      onClick={() => { setCode(''); void login.resend(phone); }}>
                {login.resendIn > 0 ? `Resend code in ${login.resendIn}s` : 'Resend code'}
              </button>
            </div>
          ) : <p className="hint">Your ride history is saved to this number.</p>}
          <LegalLinks />
        </form>
        <aside className="r-pitch">
          <h2>Bike, auto and cab rides across India</h2>
          <p>Upfront fares, verified partners and live tracking from pickup to drop.</p>
          <ul>
            <li><Icon name="cash" /><div><b>Fare before you book</b><span>Prices in rupees, taxes included. Pay by UPI or cash.</span></div></li>
            <li><Icon name="shield" /><div><b>Ride OTP at pickup</b><span>Your ride starts only when you share your code with the driver.</span></div></li>
            <li><Icon name="navigation" /><div><b>Live tracking</b><span>Follow your driver on the map until you reach your drop.</span></div></li>
          </ul>
          <div className="r-pitch-fleet">{VEHICLES.map((v) => <div key={v.type}><VehicleArt type={v.type} size={64} /><span>{v.name}</span></div>)}</div>
        </aside>
      </div>
    </div>
  );
}

function Brand() {
  return <a className="r-brand" href={appUrl()}><Logo size={30} /><span>Safar</span></a>;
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
  const [saved, setSaved] = useLocalStorage<SavedPlaces>(`safar.saved.${me.id}`, () => ({}));
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [fareOpen, setFareOpen] = useState(false);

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

  const { data: nearby } = usePoll(async () => {
    if (tripId || !pickup) return {} as Record<VehicleType, NearbyDriver[]>;
    const entries = await Promise.all(VEHICLES.map(async (v) =>
      [v.type, await api.nearby(pickup, 5, v.type, 15).catch(() => [])] as const));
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
  // The partner is looked up by ride: riders never see a partner's id (it contains their mobile number).
  const { data: driver } = usePoll(() => (trip?.driverId ? api.driverForTrip(trip.id).catch(() => null) : Promise.resolve(null)),
    DRIVER_POLL_MS, [trip?.id, trip?.driverId]);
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
    if (!trip || !confirm('Cancel this ride? No cancellation fee is charged.')) return;
    try { await api.tripAction(trip.id, 'cancel'); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const active = trip && !TERMINAL.includes(trip.status);
  const shownPickup = trip?.pickup ?? pickup;
  const shownDrop = trip ? trip.dropoff : drop;
  // The position is only shared while the ride is on (0,0 otherwise).
  const driverPos = driver && (driver.latitude !== 0 || driver.longitude !== 0) ? { lat: driver.latitude, lon: driver.longitude } : null;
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
        <Brand />
        <span className="r-city"><Icon name="pin" size={15} />{shownPickup?.city ?? 'India'}</span>
        <div className="r-top-spacer" />
        <a className="btn btn-ghost r-drive" href={appUrl('driver/')}>Drive with Safar</a>
        <div className="r-user">
          <span className="avatar">{me.name.slice(0, 1).toUpperCase()}</span>
          <span className="r-user-name">{me.name.split(' ')[0]}</span>
          <button className="btn btn-ghost r-privacy" title="Your data and privacy" onClick={() => setPrivacyOpen(true)}>
            <Icon name="shield" size={17} /><span>Privacy</span>
          </button>
          <button className="btn btn-ghost r-signout" title="Sign out" onClick={() => { setTripId(null); onSignOut(); }}>
            <Icon name="logout" size={17} /><span>Sign out</span>
          </button>
        </div>
      </header>

      {privacyOpen && (
        <AccountPanel who="Traveller" onClose={() => setPrivacyOpen(false)}
                      extra={() => ({ savedPlaces: saved, lastPickup: pickup })}
                      forgetLocal={() => {
                        for (const k of [`safar.saved.${me.id}`, `safar.activeTrip.${me.id}`, 'safar.pickup']) localStorage.removeItem(k);
                      }} />
      )}
      <div className="r-body">
        <aside className="r-panel">
          {!tripId ? (
            <section className="r-section">
              <h1 className="r-title">Plan your ride</h1>
              <div className="r-route">
                <Stop kind="pickup" label="Pickup" value={pickup} active={editing === 'pickup'} near={pickup}
                      placeholder="Search pickup: area, street, landmark"
                      onFocus={() => setEditing('pickup')} onPick={(p) => setStop('pickup', p)}
                      extra={<button className="btn-link" onClick={useMyLocation} disabled={locating}>
                        <Icon name="locate" size={16} />{locating ? 'Finding you…' : 'Use my current location'}</button>} />
                <div className="r-route-line" />
                <Stop kind="drop" label="Drop" value={drop} active={editing === 'drop'} near={pickup}
                      placeholder="Where to? Search any place in India"
                      onFocus={() => setEditing('drop')} onPick={(p) => setStop('drop', p)} />
              </div>
              <QuickPlaces saved={saved} history={history ?? []} field={editing} current={editing === 'pickup' ? pickup : drop}
                           onPick={(p) => setStop(editing, p)} onSave={setSaved} />
              {!pickup && (
                <button className="btn-link r-locate" onClick={useMyLocation} disabled={locating}>
                  <Icon name="locate" size={16} />{locating ? 'Finding you…' : 'Use my current location'}
                </button>
              )}
              <p className="r-hint">
                Search, or tap the map to set your {editing === 'pickup' ? 'pickup point' : 'drop location'}. Drag a pin to place it exactly.
              </p>

              {pickup && drop && (
                <>
                  <h2 className="section-title">Choose a ride</h2>
                  <ul className="r-options">
                    {VEHICLES.map((v) => {
                      const q = quotes[v.type];
                      const near = nearby?.[v.type] ?? [];
                      const eta = near.length ? etaMinutes(near[0].distanceKm) : null;
                      return (
                        <li key={v.type} className={`r-option ${selected === v.type ? 'on' : ''} ${eta === null ? 'none' : ''}`}
                            onClick={() => setSelected(v.type)}>
                          <VehicleArt type={v.type} size={54} />
                          <div className="r-option-main">
                            <div className="r-option-name">{v.name} <span className="r-seats"><Icon name="user" size={13} />{v.seats}</span></div>
                            <div className="r-option-sub">{eta === null ? 'No drivers nearby' : `${eta} min away · ${v.tagline}`}</div>
                          </div>
                          <div className="r-option-price">
                            {q ? fmtMoney(q.totalFare) : '…'}
                            {q && q.surgeMultiplier > 1 && <span className="r-peak" title="High demand right now"><Icon name="trend" size={12} />Peak {q.surgeMultiplier.toFixed(1)}×</span>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="r-pay">
                    <span>Payment</span>
                    <div className="segmented">
                      {(['UPI', 'CASH'] as PaymentMethod[]).map((m) => (
                        <button key={m} className={payment === m ? 'on' : ''} onClick={() => setPayment(m)}>
                          <Icon name={m === 'UPI' ? 'phone' : 'cash'} size={15} />{m === 'UPI' ? 'UPI' : 'Cash'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button className="btn btn-primary btn-lg btn-block" disabled={booking || !selectedQuote || locatingStop} onClick={book}>
                    {booking ? 'Booking…' : `Book ${vehicle(selected).name}${selectedQuote ? ` · ${fmtMoney(selectedQuote.totalFare)}` : ''}`}
                  </button>
                  {selectedQuote && (
                    <div className="r-fare">
                      <button className="btn-link" onClick={() => setFareOpen(!fareOpen)} aria-expanded={fareOpen}>
                        Fare details<Icon name="chevronDown" size={15} className={fareOpen ? 'r-flip' : ''} />
                      </button>
                      <span className="hint">{selectedQuote.distanceKm.toFixed(1)} km{selectedQuote.routeSource === 'road' ? ' by road' : ''} · about {selectedQuote.durationMinutes} min</span>
                    </div>
                  )}
                  {selectedQuote && fareOpen && <FareBreakdown q={selectedQuote} />}
                </>
              )}
              {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
            </section>
          ) : (
            <section className="r-section">
              {!trip ? <p className="muted">Loading your ride…</p> : (
                <RideStatus trip={trip} driver={driver ?? null} driverPos={driverPos} roadKm={leg.aheadKm} me={me}
                            onCancel={cancel} onDone={() => setTripId(null)} />
              )}
              {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
            </section>
          )}

          <section className="r-section r-section-history">
            <h2 className="section-title">Recent rides</h2>
            {!history?.length ? <p className="muted small">Your rides will show up here.</p> : (
              <ul className="r-history">
                {history.map((t) => (
                  <li key={t.id} onClick={() => setTripId(t.id)}>
                    <span className="r-h-icon"><Icon name="clock" size={17} /></span>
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
                         color={driverLeg ? '#94a3b8' : '#1a56db'} weight={driverLeg ? 4 : 5} />
            )}
            {driverLeg && <RouteLine points={leg.ahead} estimated={leg.route?.source !== 'road'}
                                     color={trip.status === 'IN_PROGRESS' ? '#1a56db' : '#16a34a'} />}
            {driverLeg && <Connector points={leg.tail} />}
            {/* Keep the car and where it's heading framed as it approaches (north up). */}
            {driverLeg && <FollowFrame points={[leg.progress?.snapped ?? [driverPos.lat, driverPos.lon], [legTarget!.lat, legTarget!.lon]]} />}
            {shownPickup && <Pin point={shownPickup} kind="pickup" draggable={!tripId} onMove={(p) => void onMap(p, 'pickup')} />}
            {shownDrop && <Pin point={shownDrop} kind="drop" draggable={!tripId} onMove={(p) => void onMap(p, 'drop')} />}
            {active && trip.status !== 'REQUESTED' && driver && driverPos && (
              <VehicleMarker key={driver.driverId} variant="vehicle" type={driver.vehicleType} color="#0f172a"
                             position={leg.progress?.snapped ?? [driverPos.lat, driverPos.lon]}
                             heading={leg.progress?.roadBearing} path={leg.route?.points} duration={DRIVER_POLL_MS + 150}>
                <Tooltip>{driver.name ?? driver.driverId} · {driver.vehicleNumber}</Tooltip>
              </VehicleMarker>
            )}
          </MapBase>
        </div>
      </div>
    </div>
  );
}

function RideStatus({ trip, driver, driverPos, roadKm, me, onCancel, onDone }: {
  trip: Trip; driver: import('../shared/api').DriverView | null; driverPos: GeoPoint | null; me: Traveller;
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
        <div className="r-searching"><span className="spinner" /><TripStatusPill status={trip.status} /></div>
        <h2 className="r-big">Finding your {v.name}…</h2>
        <p className="muted">{trip.offer
          ? trip.offer.attempt > 1
            ? `The first ${v.driverNoun.toLowerCase()} couldn't take it. Asking another one nearby…`
            : `Your request is with a nearby ${v.driverNoun.toLowerCase()}. Waiting for them to accept…`
          : `Connecting you to the nearest ${v.driverNoun.toLowerCase()}.`}</p>
        <button className="btn btn-secondary btn-block" onClick={onCancel}>Cancel ride</button>
      </div>
    );
  }
  if (trip.status === 'NO_DRIVER_FOUND') {
    return (
      <div className="r-status">
        <span className="r-state-icon bad"><Icon name="xCircle" size={24} /></span>
        <h2 className="r-big">No {v.name} available right now</h2>
        <p className="muted">{trip.failureReason === 'LOCATION_SERVICE_UNAVAILABLE' || trip.failureReason === 'MATCH_TIMEOUT'
          ? 'We are having trouble reaching drivers. Please try again in a moment.'
          : 'All drivers nearby are busy. Try again, or pick another ride type.'}</p>
        <button className="btn btn-primary btn-lg btn-block" onClick={onDone}>Try again</button>
      </div>
    );
  }
  if (trip.status === 'CANCELLED') {
    return (
      <div className="r-status">
        <span className="r-state-icon"><Icon name="minusCircle" size={24} /></span>
        <h2 className="r-big">Ride cancelled</h2>
        <p className="muted">{trip.failureReason === 'RIDER_NO_SHOW'
          ? 'Your driver waited at the pickup point but could not find you.'
          : trip.failureReason === 'SUPPORT_CANCELLED'
            ? 'Safar support cancelled this ride. No cancellation fee was charged.'
            : 'No cancellation fee was charged.'}</p>
        <button className="btn btn-primary btn-lg btn-block" onClick={onDone}>Book a ride</button>
      </div>
    );
  }
  if (trip.status === 'COMPLETED') {
    return (
      <div className="r-status">
        <span className="r-state-icon good"><Icon name="check" size={26} /></span>
        <h2 className="r-big">You have reached {placeName(trip.dropoff)}</h2>
        <div className="r-paybox">
          <span>{trip.paymentMethod === 'UPI' ? 'Pay via UPI' : 'Pay in cash'}</span>
          <strong>{fmtMoney(trip.fare.totalFare)}</strong>
        </div>
        {driver && <p className="muted small">Ride with {driver.name ?? driver.driverId} · {driver.vehicleNumber}</p>}
        <RateDriver trip={trip} name={driver?.name ?? 'your driver'} />
        <Receipt trip={trip} driver={driver} me={me} />
        <button className="btn btn-primary btn-lg btn-block" onClick={onDone}>Book another ride</button>
      </div>
    );
  }

  const arrived = trip.status === 'DRIVER_ASSIGNED' && (straight(trip.pickup) ?? 1) < 0.03;
  return (
    <div className="r-status">
      <TripStatusPill status={trip.status} />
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
          <span><Icon name="shield" size={16} />Share this OTP with your driver</span>
          <div className="r-otp-digits">{trip.otp.split('').map((d, i) => <b key={i}>{d}</b>)}</div>
        </div>
      )}

      {driver && (
        <div className="r-driver">
          <div className="avatar avatar-lg">{(driver.name ?? 'D').slice(0, 1)}</div>
          <div className="r-driver-main">
            <div className="r-driver-name">{driver.name ?? driver.driverId} <span className="rating"><Icon name="star" size={13} filled />{driver.rating.toFixed(1)}</span></div>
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
      <div className="r-ride-actions">
        <ShareRide trip={trip} driver={driver} />
        <a className="btn btn-danger" href="tel:112"><Icon name="phone" size={16} />Emergency 112</a>
      </div>
      {trip.status === 'DRIVER_ASSIGNED' && <button className="btn btn-secondary btn-block" onClick={onCancel}>Cancel ride</button>}
      {trip.status === 'IN_PROGRESS' && <p className="r-safety"><Icon name="shield" size={16} />Share your ride with family or friends so they can follow your trip.</p>}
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
                  className={n <= shown ? 'on' : ''} onMouseEnter={() => !stars && setHover(n)} onClick={() => rate(n)}>
                  <Icon name="star" size={28} filled={n <= shown} /></button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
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

interface SavedPlaces { home?: GeoPoint; work?: GeoPoint }

/** One-tap places: Home, Work and recent destinations, for whichever field is being set. */
function QuickPlaces({ saved, history, field, current, onPick, onSave }: {
  saved: SavedPlaces; history: Trip[]; field: Field; current: GeoPoint | null;
  onPick: (p: GeoPoint) => void; onSave: (s: SavedPlaces) => void;
}) {
  const savable = current && current.label !== LOCATING ? current : null;
  const same = (a?: GeoPoint, b?: GeoPoint) => !!a && !!b && haversineKm(a, b) < 0.05;
  const recents: GeoPoint[] = [];
  for (const t of history) {
    const p = t.dropoff;
    if (![saved.home, saved.work, ...recents].some((x) => same(x, p))) recents.push(p);
    if (recents.length === 3) break;
  }
  const slot = (key: 'home' | 'work', icon: IconName, name: string) => {
    const p = saved[key];
    if (!p) {
      return (
        <button key={key} className="r-chip r-chip-add" disabled={!savable}
                title={savable ? `Save "${placeName(savable)}" as ${name}` : `Choose a ${field === 'pickup' ? 'pickup' : 'drop'} first, then save it as ${name}`}
                onClick={() => savable && onSave({ ...saved, [key]: { ...savable } })}>
          <Icon name={icon} size={15} />Save as {name}
        </button>
      );
    }
    return (
      <span key={key} className="r-chip">
        <button onClick={() => onPick(p)} title={`${name}: ${p.address ?? placeName(p)}`}><Icon name={icon} size={15} /><b>{name}</b><span>{placeName(p)}</span></button>
        <button className="r-chip-x" aria-label={`Forget ${name}`} onClick={() => onSave({ ...saved, [key]: undefined })}><Icon name="x" size={13} /></button>
      </span>
    );
  };
  return (
    <div className="r-chips" aria-label="Saved and recent places">
      {slot('home', 'home', 'Home')}
      {slot('work', 'building', 'Work')}
      {recents.map((p) => (
        <span key={`${p.lat},${p.lon}`} className="r-chip">
          <button onClick={() => onPick(p)} title={p.address ?? placeName(p)}><Icon name="clock" size={15} /><span>{placeName(p)}</span></button>
        </span>
      ))}
    </div>
  );
}

function FareBreakdown({ q }: { q: import('../shared/api').Quote }) {
  const peak = q.totalFare - q.baseFare;
  return (
    <dl className="r-breakdown">
      <dt>Ride fare</dt><dd>{fmtMoney(q.baseFare)}</dd>
      <dt className="sub">Base fare, {q.distanceKm.toFixed(1)} km and {q.durationMinutes} min</dt><dd />
      {q.surgeMultiplier > 1 && <><dt>Peak pricing ({q.surgeMultiplier.toFixed(1)}×)</dt><dd>{fmtMoney(peak)}</dd></>}
      <dt className="total">Total</dt><dd className="total">{fmtMoney(q.totalFare)}</dd>
      <dt className="sub">Taxes included. Fixed before you book: the fare does not change with traffic.</dt><dd />
    </dl>
  );
}

/** Sends the ride details (driver, vehicle, route) through the phone's share sheet, or copies them. */
function ShareRide({ trip, driver }: { trip: Trip; driver: import('../shared/api').DriverView | null }) {
  const [copied, setCopied] = useState(false);
  const text = [
    `I'm on a Safar ${vehicle(trip.vehicleType).name} ride from ${placeName(trip.pickup)} to ${placeName(trip.dropoff)}.`,
    driver && `Driver: ${driver.name ?? 'Safar partner'}, vehicle ${driver.vehicleNumber ?? ''}.`,
    `Booked at ${fmtTime(trip.createdAt)} on ${fmtDate(trip.createdAt)}. Ride id ${trip.id.slice(0, 8)}.`,
  ].filter(Boolean).join(' ');
  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ title: 'My Safar ride', text }); return; }
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch { /* the person closed the share sheet */ }
  };
  return (
    <button className="btn btn-secondary" onClick={share}>
      <Icon name={copied ? 'check' : 'users'} size={16} />{copied ? 'Copied ride details' : 'Share ride'}
    </button>
  );
}

/** Printable receipt for a completed ride (print it, or save it as PDF from the print dialog). */
function Receipt({ trip, driver, me }: { trip: Trip; driver: import('../shared/api').DriverView | null; me: Traveller }) {
  const [open, setOpen] = useState(false);
  const f = trip.fare;
  return (
    <>
      <button className="btn btn-secondary btn-block" onClick={() => setOpen(true)}><Icon name="list" size={16} />View receipt</button>
      {open && createPortal(
        <div className="r-modal" role="dialog" aria-modal="true" aria-label="Ride receipt" onClick={() => setOpen(false)}>
          <div className="r-receipt" onClick={(e) => e.stopPropagation()}>
            <div className="r-receipt-head">
              <div className="r-brand"><Logo size={28} /><span>Safar</span></div>
              <div className="r-receipt-meta"><b>Ride receipt</b><span>{fmtDate(trip.updatedAt)}, {fmtTime(trip.updatedAt)}</span></div>
            </div>
            <div className="r-receipt-total"><span>Total paid by {trip.paymentMethod === 'UPI' ? 'UPI' : 'cash'}</span><strong>{fmtMoney(f.totalFare)}</strong></div>
            <dl className="r-breakdown">
              <dt>Ride fare</dt><dd>{fmtMoney(f.totalFare / (f.surgeMultiplier || 1))}</dd>
              {f.surgeMultiplier > 1 && <><dt>Peak pricing ({f.surgeMultiplier.toFixed(1)}×)</dt><dd>{fmtMoney(f.totalFare - f.totalFare / f.surgeMultiplier)}</dd></>}
              <dt className="total">Total (taxes included)</dt><dd className="total">{fmtMoney(f.totalFare)}</dd>
            </dl>
            <div className="r-receipt-legs">
              <div><span className="r-stop-dot pickup" /><div><small>Pickup</small><b>{placeName(trip.pickup)}</b><em>{trip.pickup.address}</em></div></div>
              <div><span className="r-stop-dot drop" /><div><small>Drop</small><b>{placeName(trip.dropoff)}</b><em>{trip.dropoff.address}</em></div></div>
            </div>
            <dl className="r-kv">
              <dt>Traveller</dt><dd>{me.name} · +91 {me.phone}</dd>
              <dt>Ride</dt><dd>{vehicle(trip.vehicleType).name} · {f.distanceKm.toFixed(1)} km</dd>
              {driver && <><dt>Partner</dt><dd>{driver.name ?? driver.driverId} · {driver.vehicleNumber}</dd></>}
              <dt>Booked</dt><dd>{fmtDate(trip.createdAt)}, {fmtTime(trip.createdAt)}</dd>
              <dt>Ride id</dt><dd className="r-mono">{trip.id}</dd>
            </dl>
            <div className="r-receipt-actions">
              <button className="btn btn-secondary" onClick={() => setOpen(false)}>Close</button>
              <button className="btn btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
