import { useEffect, useRef, useState } from 'react';
import { Marker, Tooltip } from 'react-leaflet';
import { api, type GeoPoint, type Trip, type VehicleType } from '../shared/api';
import { FitTo, MapBase, MapClick } from '../shared/MapBase';
import { driverIcon, stopIcon } from '../shared/icons';
import { fmtKm, fmtMoney, haversineKm, inIndia, placeName } from '../shared/geo';
import { PlaceSearch, describe, useAddress } from '../shared/places';
import { useLocalStorage, usePoll } from '../shared/hooks';
import { signOut, useSession } from '../shared/auth';
import { useOtpLogin } from '../shared/login';
import { MovingMarker, RouteLine, currentPosition, metres, pointAlong, useGps, useRoute } from '../shared/route';
import { Circle } from 'react-leaflet';
import { NumberPlate, VEHICLES, VehicleArt, vehicle } from '../shared/vehicles';

interface Profile {
  id: string; name: string; phone: string; vehicleType: VehicleType; vehicleNumber: string; rating: number;
}

const PLATE = /^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{4}$/;

export default function DriverApp() {
  const session = useSession();
  const [profile, setProfile] = useLocalStorage<Profile | null>('safar.partner', () => null);
  if (!session) return <PhoneLogin />;
  if (!profile || profile.id !== session.subject) {
    return <Onboarding id={session.subject} name={session.name ?? ''} phone={session.phone ?? ''} onDone={setProfile} />;
  }
  return <Dashboard profile={profile} onLogout={signOut} />;
}

function Hero() {
  return (
    <div className="d-hero">
      <div className="d-brand"><span className="d-logo">S</span>Safar <b>Partner</b></div>
      <h1>Drive with Safar.<br /><span className="grad-text">Earn on your own time.</span></h1>
      <p>Zero commission on your first 10 rides. Daily payouts to your bank.</p>
    </div>
  );
}

/** Step 1: verify the partner's mobile number with a one-time code. */
function PhoneLogin() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const login = useOtpLogin('DRIVER');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return login.setError('Please enter your full name.');
    if (!login.sent) void login.sendCode(phone);
    else void login.verify(phone, code, name.trim());
  };
  return (
    <div className="d-app d-onboard">
      <Hero />
      <form className="d-form" onSubmit={submit}>
        <label>Full name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ramesh Kumar"
                               disabled={!!login.sent} /></label>
        <label>Mobile number
          <div className="d-phone"><span>+91</span><input inputMode="numeric" maxLength={10} value={phone} disabled={!!login.sent}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} placeholder="98450 12345" /></div>
        </label>
        {login.sent && (
          <label>6-digit code sent to +91 {phone}
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus placeholder="••••••"
                   onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </label>
        )}
        {login.sent && (
          <button type="button" className="d-link" disabled={login.resendIn > 0 || login.busy}
                  onClick={() => { setCode(''); void login.resend(phone); }}>
            {login.resendIn > 0 ? `Resend code in ${login.resendIn}s` : 'Resend code'}
          </button>
        )}
        {login.sent?.devOtp && <p className="d-fine">Demo mode (no SMS gateway): your code is <b>{login.sent.devOtp}</b></p>}
        {login.error && <p className="d-error">{login.error}</p>}
        <button className="d-primary" disabled={login.busy}>
          {login.busy ? 'Please wait…' : login.sent ? 'Verify and continue' : 'Send code'}
        </button>
        {login.sent && (
          <button type="button" className="d-link" onClick={() => { setCode(''); login.changeNumber(); }}>Change number</button>
        )}
      </form>
    </div>
  );
}

/** Step 2: vehicle and where the shift starts. */
function Onboarding({ id, name, phone, onDone }: { id: string; name: string; phone: string; onDone: (p: Profile) => void }) {
  const [type, setType] = useState<VehicleType>('AUTO');
  const [plate, setPlate] = useState('');
  const [start, setStart] = useState<GeoPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const locate = async () => {
    setLocating(true);
    setError(undefined);
    try { setStart(await describe(await currentPosition())); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLocating(false); }
  };
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const number = plate.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!PLATE.test(number)) return setError('Enter the registration number like MH 12 AB 1234.');
    if (!start) return setError('Choose where you start your shift: search your area or use your location.');
    if (!inIndia(start)) return setError('Safar operates within India only.');
    const p: Profile = { id, name: name || 'Partner', phone, vehicleType: type, vehicleNumber: number, rating: 4.8 };
    setBusy(true);
    try {
      await api.ping(p.id, start, p.vehicleType, { name: p.name, vehicleNumber: p.vehicleNumber, rating: p.rating });
      await api.setStatus(p.id, 'OFFLINE'); // registered, but starts off duty
      onDone(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="d-app d-onboard">
      <Hero />
      <form className="d-form" onSubmit={submit}>
        <p className="d-fine">Signed in as {name || 'Partner'} · +91 {phone}</p>
        <div className="d-label">Vehicle</div>
        <div className="d-vehicles stagger">
          {VEHICLES.map((v) => (
            <button type="button" key={v.type} className={type === v.type ? 'on' : ''} onClick={() => setType(v.type)}>
              <VehicleArt type={v.type} size={52} /><span>{v.name}</span>
            </button>
          ))}
        </div>
        <label>Vehicle registration number
          <input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="MH 12 AB 1234" />
        </label>
        <div className="d-label">Start your shift at</div>
        <div className="d-place">
          <PlaceSearch value={start} placeholder="Your area, city or a landmark, anywhere in India" onPick={setStart} />
        </div>
        <button type="button" className="d-link" onClick={locate} disabled={locating}>
          ◎ {locating ? 'Finding you…' : 'Use my current location'}
        </button>
        {error && <p className="d-error">{error}</p>}
        <button className="d-primary" disabled={busy}>{busy ? 'Registering…' : 'Start earning'}</button>
        <button type="button" className="d-link" onClick={signOut}>Use a different number</button>
        <p className="d-fine">Your name and vehicle number are saved on this phone and shown to travellers on your rides.</p>
      </form>
    </div>
  );
}

function Dashboard({ profile, onLogout }: { profile: Profile; onLogout: () => void }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState('');
  const [summary, setSummary] = useState<Trip | null>(null);
  const v = vehicle(profile.vehicleType);

  const { data: me } = usePoll(() => api.driver(profile.id).catch(() => null), 1500, [profile.id]);
  const { data: trips } = usePoll(() => api.trips({ driverId: profile.id, limit: 100 }), 1500, [profile.id]);

  const current = trips?.find((t) => t.status === 'DRIVER_ASSIGNED' || t.status === 'IN_PROGRESS');
  const { data: offers } = usePoll(() => api.offers(profile.id), 1000, [profile.id]);
  const offer = !current ? offers?.[0] : undefined;
  const today = new Date().toDateString();
  const todays = trips?.filter((t) => t.status === 'COMPLETED' && new Date(t.updatedAt).toDateString() === today) ?? [];
  const earnings = todays.reduce((s, t) => s + t.fare.totalFare, 0);
  const onDuty = me ? me.status !== 'OFFLINE' : false;
  const serverPos: GeoPoint | null = me ? { lat: me.latitude, lon: me.longitude } : null;

  // Live GPS: the phone's location becomes the driver's position, sent to dispatch as the driver moves.
  const [gpsOn, setGpsOn] = useLocalStorage<boolean>('safar.gps', () => false);
  const gps = useGps(gpsOn);
  const gpsPos: GeoPoint | null = gpsOn && gps.fix ? { lat: gps.fix.lat, lon: gps.fix.lon } : null;
  const pos = gpsPos ?? serverPos;
  const lastSent = useRef<{ at: number; p: [number, number] }>();
  useEffect(() => {
    if (!gpsPos) return;
    const p: [number, number] = [gpsPos.lat, gpsPos.lon];
    const last = lastSent.current;
    // Every 15 m moved, or every 4 s when standing still: frequent enough for smooth maps, light on battery.
    if (last && metres(last.p, p) < 15 && Date.now() - last.at < 4000) return;
    lastSent.current = { at: Date.now(), p };
    void api.ping(profile.id, gpsPos, profile.vehicleType,
      { name: profile.name, vehicleNumber: profile.vehicleNumber, rating: profile.rating }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gpsPos?.lat, gpsPos?.lon]);

  // This page is the driver's phone: while on duty it sends a GPS heartbeat, or the driver drops out of dispatch.
  const posRef = useRef(pos);
  posRef.current = pos;
  useEffect(() => {
    if (!onDuty) return;
    const id = setInterval(() => {
      if (posRef.current) void api.ping(profile.id, posRef.current, profile.vehicleType,
        { name: profile.name, vehicleNumber: profile.vehicleNumber, rating: profile.rating });
    }, 8000);
    return () => clearInterval(id);
  }, [onDuty, profile]);

  useEffect(() => { setOtp(''); }, [current?.id]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const moveTo = (p: GeoPoint) => run(() => api.ping(profile.id, p, profile.vehicleType,
    { name: profile.name, vehicleNumber: profile.vehicleNumber, rating: profile.rating }));
  const setDuty = (on: boolean) => run(async () => {
    if (on && pos) await moveTo(pos);
    await api.setStatus(profile.id, on ? 'AVAILABLE' : 'OFFLINE');
  });

  const here = useAddress(pos);
  const atPickup = current && pos ? haversineKm(pos, current.pickup) < 0.1 : false;
  const atDrop = current && pos ? haversineKm(pos, current.dropoff) < 0.1 : false;
  const target = current?.status === 'IN_PROGRESS' ? current.dropoff : current?.pickup;
  const nav = useRoute(current ? pos : null, current ? target : null);

  // Demo drive: without real GPS, the vehicle drives itself along the road route to the pickup or drop.
  const [driving, setDriving] = useState(false);
  const navRef = useRef(nav.ahead);
  navRef.current = nav.ahead;
  useEffect(() => { setDriving(false); }, [current?.id, current?.status, gpsOn]);
  useEffect(() => {
    if (!driving) return;
    const path = navRef.current;
    if (!path || path.length < 2) { setDriving(false); return; }
    const speed = { BIKE: 14, AUTO: 11, CAB: 13, SEDAN: 13 }[profile.vehicleType]; // m/s, a little brisk for the demo
    let travelled = 0;
    const id = setInterval(() => {
      travelled += speed;
      const { point, done } = pointAlong(path, travelled);
      void moveTo({ lat: point[0], lon: point[1] });
      if (done) setDriving(false);
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driving]);

  return (
    <div className="d-app">
      <header className="d-top">
        <div className="d-me">
          <div className="d-avatar">{profile.name.slice(0, 1)}</div>
          <div>
            <div className="d-name">{profile.name} <span className="d-rating">★ {(me?.rating ?? profile.rating).toFixed(1)}</span></div>
            <NumberPlate number={profile.vehicleNumber} />
          </div>
        </div>
        <button className={`d-duty ${onDuty ? 'on' : ''}`} disabled={busy || me?.status === 'BUSY' || !me}
                onClick={() => setDuty(!onDuty)} title={me?.status === 'BUSY' ? 'Finish your ride first' : ''}>
          <span className="d-knob" />{onDuty ? 'ON DUTY' : 'OFF DUTY'}
        </button>
      </header>

      <div className="d-map">
        <MapBase zoom={14} center={pos ?? undefined} className="pickable">
          <MapClick onClick={(p) => { if (!gpsOn) { setDriving(false); void moveTo(p); } }} />
          <FitTo frameKey={`${current?.id ?? 'idle'}-${current?.status ?? ''}-${pos ? 'p' : ''}`}
                 points={[pos, current?.pickup, current?.status === 'IN_PROGRESS' ? current.dropoff : null].filter(Boolean) as GeoPoint[]} />
          {current && <RouteLine points={nav.ahead} color="#ffa53a" estimated={nav.route?.source !== 'road'} weight={6} />}
          {current && <Marker position={[current.pickup.lat, current.pickup.lon]} icon={stopIcon('pickup')}><Tooltip>Pickup · {placeName(current.pickup)}</Tooltip></Marker>}
          {current?.status === 'IN_PROGRESS' && <Marker position={[current.dropoff.lat, current.dropoff.lon]} icon={stopIcon('drop')}><Tooltip>Drop · {placeName(current.dropoff)}</Tooltip></Marker>}
          {gpsOn && gps.fix && <Circle center={[gps.fix.lat, gps.fix.lon]} radius={gps.fix.accuracy}
                                        pathOptions={{ color: '#3b82f6', weight: 1, fillOpacity: 0.12 }} />}
          {pos && <MovingMarker position={[pos.lat, pos.lon]} zIndexOffset={1000} duration={gpsPos ? 800 : 1500}
                                icon={driverIcon(profile.vehicleType, onDuty ? '#191919' : '#8a8a8a', true)}><Tooltip>You</Tooltip></MovingMarker>}
        </MapBase>
        <div className="d-map-hint">
          {gpsOn
            ? gps.error ?? (gps.fix ? `Live GPS · ±${Math.round(gps.fix.accuracy)} m` : 'Getting your GPS location…')
            : `Tap the map to move your ${v.name.toLowerCase()} (demo)`}
        </div>
        <button className={`d-gps ${gpsOn ? 'on' : ''} ${gps.error ? 'bad' : ''}`} onClick={() => setGpsOn(!gpsOn)}
                title="Use this phone's GPS as your location">
          ◎ GPS {gpsOn ? 'ON' : 'OFF'}
        </button>
      </div>

      <section className="d-sheet">
        {offer && !summary ? (
          <RideRequest trip={offer} pos={pos} busy={busy} error={error}
                       onAccept={() => run(() => api.acceptRide(offer.id, profile.id))}
                       onDecline={() => run(() => api.declineRide(offer.id, profile.id))} />
        ) : summary ? (
          <div className="d-card d-summary">
            <div className="d-kicker">Ride completed</div>
            <h2>{summary.paymentMethod === 'CASH' ? 'Collect cash from rider' : 'Paid via UPI'}</h2>
            <div className="d-amount">{fmtMoney(summary.fare.totalFare)}</div>
            <p className="d-muted">{placeName(summary.pickup)} → {placeName(summary.dropoff)}</p>
            <button className="d-primary" onClick={() => setSummary(null)}>
              {summary.paymentMethod === 'CASH' ? 'Cash collected' : 'Done'}
            </button>
          </div>
        ) : current ? (
          <div className="d-card">
            <div className="d-kicker">{current.status === 'IN_PROGRESS' ? 'Ride in progress' : 'New ride · go to pickup'}</div>
            <div className="d-trip">
              <div className="d-leg"><span className="d-dot pickup" /><div><small>PICKUP</small>{placeName(current.pickup)}{current.pickup.address && <em className="d-addr">{current.pickup.address}</em>}</div></div>
              <div className="d-leg"><span className="d-dot drop" /><div><small>DROP</small>{placeName(current.dropoff)}{current.dropoff.address && <em className="d-addr">{current.dropoff.address}</em>}</div></div>
            </div>
            <div className="d-facts">
              <div><small>Fare</small><b>{fmtMoney(current.fare.totalFare)}</b></div>
              <div><small>Payment</small><b>{current.paymentMethod === 'UPI' ? 'UPI' : 'Cash'}</b></div>
              <div><small>{current.status === 'IN_PROGRESS' ? 'To drop' : 'To pickup'}</small><b>{nav.aheadKm !== undefined ? fmtKm(nav.aheadKm) : pos && target ? fmtKm(haversineKm(pos, target)) : '—'}</b></div>
            </div>

            {current.status === 'DRIVER_ASSIGNED' && !atPickup && (
              <div className="d-actions">
                <NavButtons gpsOn={gpsOn} driving={driving} busy={busy} canDrive={!!nav.ahead}
                            onDrive={() => setDriving(!driving)} onArrive={() => { setDriving(false); void moveTo(current.pickup); }}
                            arriveLabel="Reached pickup" />
              </div>
            )}
            {current.status === 'DRIVER_ASSIGNED' && atPickup && (
              <form className="d-otp" onSubmit={(e) => { e.preventDefault(); void run(() => api.startTrip(current.id, otp)); }}>
                <label>Ask the rider for their 4-digit OTP</label>
                <input inputMode="numeric" autoFocus maxLength={4} value={otp} placeholder="• • • •"
                       onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} />
                <button className="d-primary" disabled={busy || otp.length !== 4}>Start ride</button>
                <button type="button" className="d-ghost" disabled={busy}
                        onClick={() => { if (confirm('Cancel this ride because the rider did not come?')) void run(() => api.reportNoShow(current.id, profile.id)); }}>
                  Rider didn't come
                </button>
              </form>
            )}
            {current.status === 'IN_PROGRESS' && (
              <div className="d-actions">
                {!atDrop
                  ? <NavButtons gpsOn={gpsOn} driving={driving} busy={busy} canDrive={!!nav.ahead}
                                onDrive={() => setDriving(!driving)} onArrive={() => { setDriving(false); void moveTo(current.dropoff); }}
                                arriveLabel="Reached drop" />
                  : <button className="d-primary" disabled={busy}
                            onClick={() => run(async () => { const t = await api.tripAction(current.id, 'complete'); setSummary(t); })}>
                      End ride
                    </button>}
              </div>
            )}
            {error && <p className="d-error">{error}</p>}
          </div>
        ) : (
          <div className="d-card">
            {onDuty ? (
              <div className="d-waiting"><span className="d-radar" /><div>
                <h2>You're online</h2>
                <p className="d-muted">Looking for {v.name} rides near {here ? placeName(here) : 'you'}…</p>
              </div></div>
            ) : (
              <div><h2>You're off duty</h2><p className="d-muted">Go on duty to start getting ride requests.</p>
                <button className="d-primary" disabled={busy || !me} onClick={() => setDuty(true)}>Go on duty</button></div>
            )}
            {error && <p className="d-error">{error}</p>}
          </div>
        )}

        <div className="d-stats stagger">
          <div><small>Today's earnings</small><b>{fmtMoney(earnings)}</b></div>
          <div><small>Rides today</small><b>{todays.length}</b></div>
          <div><small>Rating</small><b>★ {(me?.rating ?? profile.rating).toFixed(1)}</b></div>
        </div>
        <button className="d-logout" onClick={() => { void api.setStatus(profile.id, 'OFFLINE').catch(() => {}); onLogout(); }}>Log out</button>
      </section>
    </div>
  );
}

/** The ride request card every ride-hailing driver knows: where, how much, and a countdown to accept. */
function RideRequest({ trip, pos, busy, error, onAccept, onDecline }: {
  trip: Trip; pos: GeoPoint | null; busy: boolean; error?: string; onAccept: () => void; onDecline: () => void;
}) {
  const expires = new Date(trip.offer!.expiresAt).getTime();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  const total = 20_000;
  const left = Math.max(0, expires - now);
  const toPickup = pos ? haversineKm(pos, trip.pickup) : trip.offer!.distanceKm;
  const tripKm = trip.fare.distanceKm ?? haversineKm(trip.pickup, trip.dropoff); // road distance the fare was priced on
  const R = 26, C = 2 * Math.PI * R;
  return (
    <div className="d-card d-request">
      <div className="d-request-head">
        <div>
          <div className="d-kicker">New {vehicle(trip.vehicleType).name} request</div>
          <div className="d-amount">{fmtMoney(trip.fare.totalFare)}</div>
          <div className="d-muted">{trip.paymentMethod === 'UPI' ? 'UPI' : 'Cash'} · {fmtKm(tripKm)} trip
            {trip.fare.surgeMultiplier > 1 && <span className="d-peak"> · ⚡ {trip.fare.surgeMultiplier.toFixed(1)}×</span>}</div>
        </div>
        <svg className="d-timer" width="64" height="64" viewBox="0 0 64 64" aria-label={`${Math.ceil(left / 1000)} seconds left`}>
          <circle cx="32" cy="32" r={R} className="d-timer-track" />
          <circle cx="32" cy="32" r={R} className="d-timer-bar" strokeDasharray={C}
                  strokeDashoffset={C * (1 - left / total)} transform="rotate(-90 32 32)" />
          <text x="32" y="38" textAnchor="middle">{Math.ceil(left / 1000)}</text>
        </svg>
      </div>
      <div className="d-trip">
        <div className="d-leg"><span className="d-dot pickup" /><div><small>PICKUP · {fmtKm(toPickup)} away</small>{placeName(trip.pickup)}{trip.pickup.address && <em className="d-addr">{trip.pickup.address}</em>}</div></div>
        <div className="d-leg"><span className="d-dot drop" /><div><small>DROP</small>{placeName(trip.dropoff)}{trip.dropoff.address && <em className="d-addr">{trip.dropoff.address}</em>}</div></div>
      </div>
      <div className="d-actions d-request-actions">
        <button className="d-ghost" disabled={busy} onClick={onDecline}>Decline</button>
        <button className="d-primary d-accept btn-glow" disabled={busy || left === 0} onClick={onAccept}>Accept</button>
      </div>
      {error && <p className="d-error">{error}</p>}
    </div>
  );
}

/** With live GPS the driver just drives; in the demo the vehicle can drive itself along the road route. */
function NavButtons({ gpsOn, driving, busy, canDrive, onDrive, onArrive, arriveLabel }: {
  gpsOn: boolean; driving: boolean; busy: boolean; canDrive: boolean;
  onDrive: () => void; onArrive: () => void; arriveLabel: string;
}) {
  if (gpsOn) return <p className="d-muted">Follow the yellow route. Your position updates from GPS.</p>;
  return (
    <>
      <button className="d-primary" disabled={!canDrive} onClick={onDrive}>{driving ? 'Pause' : 'Navigate (demo drive)'}</button>
      <button className="d-ghost" disabled={busy} onClick={onArrive}>{arriveLabel}</button>
    </>
  );
}
