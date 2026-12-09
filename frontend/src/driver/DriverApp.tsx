import { useEffect, useRef, useState } from 'react';
import { Marker, Tooltip } from 'react-leaflet';
import { api, type GeoPoint, type Trip, type VehicleType } from '../shared/api';
import { MapBase, MapClick } from '../shared/MapBase';
import { stopIcon } from '../shared/icons';
import { fmtDate, fmtKm, fmtMoney, fmtTime, haversineKm, inIndia, placeName } from '../shared/geo';
import { Segmented } from '../shared/ui';
import { PlaceSearch, describe, useAddress } from '../shared/places';
import { useLocalStorage, usePoll } from '../shared/hooks';
import { useSession } from '../shared/auth';
import { logOut } from '../shared/api';
import { AccountPanel, LegalLinks, TermsCheck } from '../shared/privacy';
import { useOtpLogin } from '../shared/login';
import { Connector, RouteLine, currentPosition, metres, pointAlong, useGps, useRoute } from '../shared/route';
import { NavCamera, NextTurnBanner, VehicleMarker, useVehicleTrack, type CameraMode } from '../shared/nav';
import { Circle } from 'react-leaflet';
import { NumberPlate, VEHICLES, VehicleArt, vehicle } from '../shared/vehicles';
import { Icon, Logo } from '../shared/Icon';
import { DEMO, appUrl } from '../shared/demoMode';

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
  return <Dashboard profile={profile} onLogout={() => void logOut()} onDeleted={() => setProfile(null)} />;
}

/** The demo drive's position updates (and the vehicle's glide between them). */
const DEMO_TICK_MS = 1000;

function Brand() {
  return <div className="d-brand"><Logo size={30} /><span>Safar</span><em>Partner</em></div>;
}

/** Sign-up screens: the form on the left, what partners get on the right. */
function OnboardShell({ step, title, sub, children }: { step: number; title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="d-onboard">
      <header className="d-top"><Brand /><div className="d-top-spacer" /><a className="btn btn-ghost" href={appUrl()}>Book a ride instead</a></header>
      <div className="d-onboard-body">
        <div className="d-onboard-main">
          <div className="d-steps" aria-label={`Step ${step} of 2`}>
            <span className={step >= 1 ? 'on' : ''}>1. Verify number</span>
            <span className={step >= 2 ? 'on' : ''}>2. Vehicle details</span>
          </div>
          <h1 className="d-title">{title}</h1>
          <p className="muted d-sub">{sub}</p>
          {children}
        </div>
        <aside className="d-pitch">
          <h2>Drive with Safar and earn on your own schedule</h2>
          <ul>
            <li><Icon name="wallet" /><div><b>Zero commission on your first 10 rides</b><span>Keep the full fare while you get started.</span></div></li>
            <li><Icon name="clock" /><div><b>Go on duty when it suits you</b><span>No fixed shifts. Switch off any time.</span></div></li>
            <li><Icon name="bank" /><div><b>Daily payouts</b><span>UPI fares are settled to your bank account every day.</span></div></li>
          </ul>
        </aside>
      </div>
    </div>
  );
}

/** Step 1: verify the partner's mobile number with a one-time code. */
function PhoneLogin() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [agreed, setAgreed] = useState(false);
  const login = useOtpLogin('DRIVER');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return login.setError('Please enter your full name.');
    if (!login.sent) void login.sendCode(phone);
    else void login.verify(phone, code, name.trim(), agreed);
  };
  return (
    <OnboardShell step={1} title="Become a Safar partner" sub="Sign up with your mobile number. We will send you a one-time code.">
      <form className="d-form" onSubmit={submit}>
        <label className="field">Full name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ramesh Kumar"
                               disabled={!!login.sent} autoComplete="name" /></label>
        <label className="field">Mobile number
          <div className="input-group"><span>+91</span><input inputMode="numeric" maxLength={10} value={phone} disabled={!!login.sent}
            autoComplete="tel-national" onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} placeholder="98450 12345" /></div>
        </label>
        {login.sent && (
          <label className="field">6-digit code sent to +91 {phone}
            <input className="input-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} autoFocus placeholder="000000"
                   onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </label>
        )}
        {login.sent?.devOtp && <p className="notice notice-warn">Demo mode (no SMS gateway). Your code is <b>{login.sent.devOtp}</b></p>}
        {login.sent && <TermsCheck checked={agreed} onChange={setAgreed} />}
        {login.error && <p className="error"><Icon name="alert" size={16} />{login.error}</p>}
        <button className="btn btn-primary btn-lg btn-block" disabled={login.busy || (!!login.sent && !agreed)}>
          {login.busy ? 'Please wait…' : login.sent ? 'Verify and continue' : 'Send code'}
        </button>
        {login.sent && (
          <div className="d-links">
            <button type="button" className="btn-link" onClick={() => { setCode(''); login.changeNumber(); }}>Change number</button>
            <button type="button" className="btn-link" disabled={login.resendIn > 0 || login.busy}
                    onClick={() => { setCode(''); void login.resend(phone); }}>
              {login.resendIn > 0 ? `Resend code in ${login.resendIn}s` : 'Resend code'}
            </button>
          </div>
        )}
        <LegalLinks />
      </form>
    </OnboardShell>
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
    <OnboardShell step={2} title="Add your vehicle" sub={`Signed in as ${name || 'Partner'} · +91 ${phone}`}>
      <form className="d-form" onSubmit={submit}>
        <div className="d-label">Vehicle type</div>
        <div className="d-vehicles">
          {VEHICLES.map((v) => (
            <button type="button" key={v.type} className={type === v.type ? 'on' : ''} onClick={() => setType(v.type)}>
              <VehicleArt type={v.type} size={52} /><span>{v.name}</span>
            </button>
          ))}
        </div>
        <label className="field">Vehicle registration number
          <input value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="MH 12 AB 1234" />
        </label>
        <div className="d-label">Start your shift at</div>
        <div className="d-place">
          <Icon name="search" size={17} />
          <PlaceSearch value={start} placeholder="Your area, city or a landmark, anywhere in India" onPick={setStart} />
        </div>
        <button type="button" className="btn-link" onClick={locate} disabled={locating}>
          <Icon name="locate" size={16} />{locating ? 'Finding you…' : 'Use my current location'}
        </button>
        {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy ? 'Registering…' : 'Start earning'}</button>
        <p className="hint">Your name and vehicle number are saved on this phone and shown to travellers on your rides.</p>
        <button type="button" className="btn-link" onClick={() => void logOut()}>Use a different number</button>
      </form>
    </OnboardShell>
  );
}

function Dashboard({ profile, onLogout, onDeleted }: { profile: Profile; onLogout: () => void; onDeleted: () => void }) {
  const [error, setError] = useState<string>();
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState('');
  const [summary, setSummary] = useState<Trip | null>(null);
  const v = vehicle(profile.vehicleType);

  const { data: me } = usePoll(() => api.driver(profile.id).catch(() => null), 1500, [profile.id]);
  const { data: trips } = usePoll(() => api.trips({ driverId: profile.id, limit: 200 }), 1500, [profile.id]);
  const [tab, setTab] = useState<'ride' | 'earnings'>('ride');

  const current = trips?.find((t) => t.status === 'DRIVER_ASSIGNED' || t.status === 'IN_PROGRESS');
  const { data: offers } = usePoll(() => api.offers(profile.id), 1000, [profile.id]);
  const offer = !current ? offers?.[0] : undefined;
  useOfferAlert(offer?.id);
  const today = new Date().toDateString();
  const todays = trips?.filter((t) => t.status === 'COMPLETED' && new Date(t.updatedAt).toDateString() === today) ?? [];
  const earnings = todays.reduce((s, t) => s + t.fare.totalFare, 0);
  const onDuty = me ? me.status !== 'OFFLINE' : false;
  const serverPos: GeoPoint | null = me ? { lat: me.latitude, lon: me.longitude } : null;

  // Live GPS: the phone's location becomes the driver's position, sent to dispatch as the driver moves.
  const [gpsOn, setGpsOn] = useLocalStorage<boolean>('safar.gps', () => false);
  const gps = useGps(gpsOn);
  const gpsPos: GeoPoint | null = gpsOn && gps.fix ? { lat: gps.fix.lat, lon: gps.fix.lon } : null;
  // Demo moves (map taps, the demo drive) show at once, before dispatch echoes them back.
  const [demoPos, setDemoPos] = useState<GeoPoint | null>(null);
  const pos = gpsPos ?? demoPos ?? serverPos;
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
  const moveTo = (p: GeoPoint) => (setDemoPos(p), run(() => api.ping(profile.id, p, profile.vehicleType,
    { name: profile.name, vehicleNumber: profile.vehicleNumber, rating: profile.rating })));
  const setDuty = (on: boolean) => run(async () => {
    if (on && pos) await moveTo(pos);
    await api.setStatus(profile.id, on ? 'AVAILABLE' : 'OFFLINE');
  });

  const here = useAddress(pos);
  const atPickup = current && pos ? haversineKm(pos, current.pickup) < 0.1 : false;
  const atDrop = current && pos ? haversineKm(pos, current.dropoff) < 0.1 : false;
  const target = current?.status === 'IN_PROGRESS' ? current.dropoff : current?.pickup;
  const track = useVehicleTrack();
  const nav = useRoute(current ? pos : null, current ? target : null, { heading: track.current?.heading });
  const moving = gpsOn && gps.fix?.speedKmh != null && gps.fix.speedKmh > 3;
  const gpsHeading = moving && gps.fix?.heading != null && !Number.isNaN(gps.fix.heading) ? gps.fix.heading : null;

  // Once dispatch has our demo move, the server position takes over again.
  useEffect(() => {
    if (demoPos && serverPos && metres([demoPos.lat, demoPos.lon], [serverPos.lat, serverPos.lon]) < 3 && !driving) setDemoPos(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverPos?.lat, serverPos?.lon]);

  // Demo drive: without real GPS, the vehicle drives itself along the road route to the pickup or drop,
  // easing off for turns like a driver would.
  const [driving, setDriving] = useState(false);
  const navRef = useRef(nav);
  navRef.current = nav;
  useEffect(() => { setDriving(false); }, [current?.id, current?.status, gpsOn]);
  useEffect(() => {
    if (!driving) return;
    const path = navRef.current.ahead;
    if (!path || path.length < 2) { setDriving(false); return; }
    const cruise = { BIKE: 14, AUTO: 11, CAB: 13, SEDAN: 13 }[profile.vehicleType]; // m/s, a little brisk for the demo
    let travelled = 0;
    let speed = cruise * 0.4;
    const id = setInterval(() => {
      const turnIn = navRef.current.progress?.next?.inMetres ?? Infinity;
      const want = turnIn < 40 ? cruise * 0.45 : turnIn < 110 ? cruise * 0.7 : cruise;
      speed += (want - speed) * 0.5;
      travelled += speed * DEMO_TICK_MS / 1000;
      const { point, done } = pointAlong(path, travelled);
      void moveTo({ lat: point[0], lon: point[1] });
      if (done) setDriving(false);
    }, DEMO_TICK_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driving]);

  // The camera: the whole route when a ride starts; as soon as the vehicle moves it follows heading-up, like a
  // car navigator. Touching the map hands control to the driver; it re-centres itself after a quiet spell.
  const [cam, setCam] = useState<CameraMode>('overview');
  const legStart = useRef<GeoPoint | null>(null);
  const choseOverview = useRef(false);
  const legKey = `${current?.id ?? 'idle'}-${current?.status ?? ''}`;
  useEffect(() => {
    setCam('overview');
    legStart.current = pos;
    choseOverview.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legKey]);
  useEffect(() => {
    if (!current || !pos || cam !== 'overview' || choseOverview.current) return;
    if (!legStart.current) { legStart.current = pos; return; }
    if (moving || metres([legStart.current.lat, legStart.current.lon], [pos.lat, pos.lon]) > 10) setCam('follow');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos?.lat, pos?.lon, moving]);
  const [touchedAt, setTouchedAt] = useState(0);
  useEffect(() => {
    if (cam !== 'free' || !current || choseOverview.current || !(driving || moving)) return;
    const t = setTimeout(() => setCam('follow'), 12_000);
    return () => clearTimeout(t);
  }, [cam, touchedAt, current?.id, driving, moving]);
  const onUserMove = () => {
    setTouchedAt(Date.now());
    if (cam !== 'free') setCam('free');
  };
  const shown: [number, number] | null = pos
    ? (current && nav.progress?.snapped ? nav.progress.snapped : [pos.lat, pos.lon]) : null;
  const tickMs = gpsPos ? 1000 : demoPos ? DEMO_TICK_MS : 1500;

  return (
    <div className="d-app">
      <header className="d-top">
        <Brand />
        <div className="d-top-spacer" />
        <button className={`d-duty ${onDuty ? 'on' : ''}`} disabled={busy || me?.status === 'BUSY' || !me} role="switch" aria-checked={onDuty}
                onClick={() => setDuty(!onDuty)} title={me?.status === 'BUSY' ? 'Finish your ride first' : ''}>
          <span className="d-switch"><span className="d-knob" /></span>{onDuty ? 'On duty' : 'Off duty'}
        </button>
        <button className="btn btn-ghost d-logout" title="Your data and privacy" onClick={() => setPrivacyOpen(true)}>
          <Icon name="shield" size={17} /><span>Privacy</span>
        </button>
        <button className="btn btn-ghost d-logout" title="Log out"
                onClick={() => { void api.setStatus(profile.id, 'OFFLINE').catch(() => {}).finally(onLogout); }}>
          <Icon name="logout" size={17} /><span>Log out</span>
        </button>
      </header>
      {privacyOpen && (
        <AccountPanel who="Partner" onClose={() => setPrivacyOpen(false)}
                      extra={async () => ({ partnerProfile: await api.driver(profile.id).catch(() => null), savedOnThisDevice: profile })}
                      beforeDelete={() => api.deletePartnerProfile(profile.id)}
                      forgetLocal={onDeleted} />
      )}

      <div className="d-body">

      <div className={`d-map ${current ? 'navigating' : ''}`}>
        <MapBase zoom={14} center={pos ?? undefined} className="pickable" rotatable>
          <MapClick onClick={(p) => { if (!gpsOn) { setDriving(false); void moveTo(p); } }} />
          <NavCamera track={track} mode={current ? cam : 'overview'} onUserMove={onUserMove}
                     overviewKey={`${legKey}-${pos ? 'p' : ''}-${cam}`}
                     overview={[pos, current ? target : null].filter(Boolean) as GeoPoint[]} />
          {current && <RouteLine points={nav.ahead} color="#1a56db" estimated={nav.route?.source !== 'road'} weight={cam === 'follow' ? 8 : 6} />}
          {current && <Connector points={nav.tail} />}
          {current && <Marker position={[current.pickup.lat, current.pickup.lon]} icon={stopIcon('pickup')}><Tooltip>Pickup · {placeName(current.pickup)}</Tooltip></Marker>}
          {current?.status === 'IN_PROGRESS' && <Marker position={[current.dropoff.lat, current.dropoff.lon]} icon={stopIcon('drop')}><Tooltip>Drop · {placeName(current.dropoff)}</Tooltip></Marker>}
          {gpsOn && gps.fix && <Circle center={[gps.fix.lat, gps.fix.lon]} radius={gps.fix.accuracy}
                                        pathOptions={{ color: '#1a56db', weight: 1, fillOpacity: 0.12 }} />}
          {shown && (
            <VehicleMarker variant={current ? 'nav' : 'vehicle'} type={profile.vehicleType}
                           color={current ? '#1a56db' : onDuty ? '#0f172a' : '#94a3b8'}
                           position={shown} heading={gpsHeading ?? nav.progress?.roadBearing} path={nav.route?.points}
                           duration={tickMs + 80} track={track}>
              <Tooltip>You</Tooltip>
            </VehicleMarker>
          )}
        </MapBase>
        {current && (
          <NextTurnBanner next={nav.progress?.next} then={nav.progress?.then} minutes={nav.aheadMinutes} km={nav.aheadKm}
                          fallback={`Head to the ${current.status === 'IN_PROGRESS' ? 'drop' : 'pickup'} · ${placeName(target!)}`} />
        )}
        {current && (cam === 'follow'
          ? <button className="nav-cam" onClick={() => { choseOverview.current = true; setCam('overview'); }}>
              <Icon name="route" size={16} />Overview</button>
          : <button className="nav-cam primary" onClick={() => { choseOverview.current = false; setCam('follow'); }}>
              <Icon name="navigation" size={16} />Re-centre</button>)}
        {!current && (
          <div className="d-map-hint">
            {gpsOn
              ? gps.error ?? (gps.fix ? `Live GPS · ±${Math.round(gps.fix.accuracy)} m` : 'Getting your GPS location…')
              : `Tap the map to move your ${v.name.toLowerCase()} (demo)`}
          </div>
        )}
        <button className={`d-gps ${gpsOn ? 'on' : ''} ${gps.error ? 'bad' : ''}`} onClick={() => setGpsOn(!gpsOn)}
                title={gps.error ?? "Use this phone's GPS as your location"} aria-pressed={gpsOn}>
          <Icon name="locate" size={15} />GPS {gpsOn ? 'on' : 'off'}
        </button>
      </div>

      <section className="d-sheet">
        <div className="d-me">
          <div className="avatar avatar-lg">{profile.name.slice(0, 1)}</div>
          <div className="d-me-main">
            <div className="d-name">{profile.name}</div>
            <div className="d-me-sub">{v.name} · <NumberPlate number={profile.vehicleNumber} /></div>
          </div>
          <span className="rating"><Icon name="star" size={14} filled />{(me?.rating ?? profile.rating).toFixed(1)}</span>
        </div>

        <Segmented value={offer && !summary ? 'ride' : tab} onChange={setTab}
                   options={[{ value: 'ride', label: 'Ride' }, { value: 'earnings', label: 'Earnings' }]} />

        {tab === 'earnings' && !(offer && !summary) ? <Earnings trips={trips ?? []} /> : <>
        {offer && !summary ? (
          <RideRequest trip={offer} pos={pos} busy={busy} error={error}
                       onAccept={() => run(() => api.acceptRide(offer.id, profile.id))}
                       onDecline={() => run(() => api.declineRide(offer.id, profile.id))} />
        ) : summary ? (
          <div className="d-card d-summary">
            <span className="d-done"><Icon name="check" size={22} /></span>
            <div className="d-kicker">Ride completed</div>
            <h2>{summary.paymentMethod === 'CASH' ? 'Collect cash from rider' : 'Paid via UPI'}</h2>
            <div className="d-amount">{fmtMoney(summary.fare.totalFare)}</div>
            <p className="d-muted">{placeName(summary.pickup)} to {placeName(summary.dropoff)}</p>
            <button className="btn btn-primary btn-lg btn-block" onClick={() => setSummary(null)}>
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
            {target && (
              <a className="btn btn-secondary btn-block" target="_blank" rel="noreferrer"
                 href={`https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lon}&travelmode=driving`}>
                <Icon name="navigation" size={16} />Navigate in Google Maps<Icon name="external" size={14} />
              </a>
            )}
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
                {DEMO && current.riderId.startsWith('sim-rider') && <small className="d-muted">Demo: simulated travellers' OTP is 1234</small>}
                <input className="input input-otp" inputMode="numeric" autoFocus maxLength={4} value={otp} placeholder="0000"
                       onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} />
                <button className="btn btn-primary btn-lg btn-block" disabled={busy || otp.length !== 4}>Start ride</button>
                <button type="button" className="btn btn-secondary btn-block" disabled={busy}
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
                  : <button className="btn btn-primary btn-lg btn-block" disabled={busy}
                            onClick={() => run(async () => { const t = await api.tripAction(current.id, 'complete'); setSummary(t); })}>
                      End ride
                    </button>}
              </div>
            )}
            {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
          </div>
        ) : (
          <div className="d-card">
            {onDuty ? (
              <div className="d-waiting"><span className="d-radar"><Icon name="navigation" size={18} /></span><div>
                <h2>You're online</h2>
                <p className="d-muted">Looking for {v.name} rides near {here ? placeName(here) : 'you'}…</p>
              </div></div>
            ) : (
              <div className="d-offduty"><h2>You're off duty</h2><p className="d-muted">Go on duty to start getting ride requests.</p>
                <button className="btn btn-primary btn-lg btn-block" disabled={busy || !me} onClick={() => setDuty(true)}><Icon name="power" size={17} />Go on duty</button></div>
            )}
            {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
          </div>
        )}

        <div className="d-stats">
          <div><small>Today's earnings</small><b>{fmtMoney(earnings)}</b></div>
          <div><small>Rides today</small><b>{todays.length}</b></div>
          <div><small>Rating</small><b>{(me?.rating ?? profile.rating).toFixed(1)}</b></div>
        </div>
        </>}
      </section>
      </div>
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
            {trip.fare.surgeMultiplier > 1 && <span className="d-peak"> · Peak {trip.fare.surgeMultiplier.toFixed(1)}×</span>}</div>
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
        <button className="btn btn-secondary btn-lg" disabled={busy} onClick={onDecline}>Decline</button>
        <button className="btn btn-success btn-lg" disabled={busy || left === 0} onClick={onAccept}><Icon name="check" size={18} />Accept</button>
      </div>
      {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
    </div>
  );
}

/** With live GPS the driver just drives; in the demo the vehicle can drive itself along the road route. */
function NavButtons({ gpsOn, driving, busy, canDrive, onDrive, onArrive, arriveLabel }: {
  gpsOn: boolean; driving: boolean; busy: boolean; canDrive: boolean;
  onDrive: () => void; onArrive: () => void; arriveLabel: string;
}) {
  if (gpsOn) return <p className="d-muted">Follow the blue route. Your position updates from GPS.</p>;
  return (
    <>
      <button className="btn btn-primary btn-lg btn-block" disabled={!canDrive} onClick={onDrive}>
        <Icon name="navigation" size={17} />{driving ? 'Pause' : 'Navigate (demo drive)'}</button>
      <button className="btn btn-secondary btn-block" disabled={busy} onClick={onArrive}>{arriveLabel}</button>
    </>
  );
}

/** A new ride request vibrates the phone and plays a short tone, so it is not missed while driving. */
function useOfferAlert(offerId: string | undefined) {
  const last = useRef<string>();
  useEffect(() => {
    if (!offerId || offerId === last.current) return;
    last.current = offerId;
    try { navigator.vibrate?.([300, 150, 300]); } catch { /* not supported */ }
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [0, 0.25].forEach((at) => {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.frequency.value = 880; g.gain.setValueAtTime(0.15, ctx.currentTime + at);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + 0.2);
        o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.2);
      });
      setTimeout(() => void ctx.close(), 1000);
    } catch { /* audio blocked until the partner has tapped the page once */ }
  }, [offerId]);
}

type Period = 'today' | 'week' | 'month';

/** Earnings by period: totals, cash to collect versus UPI, a 7-day chart and every completed ride. */
function Earnings({ trips }: { trips: Trip[] }) {
  const [period, setPeriod] = useState<Period>('today');
  const start = new Date(); start.setHours(0, 0, 0, 0);
  if (period === 'week') start.setDate(start.getDate() - 6);
  if (period === 'month') start.setDate(start.getDate() - 29);
  const done = trips.filter((t) => t.status === 'COMPLETED' && new Date(t.updatedAt) >= start);
  const sum = (xs: Trip[]) => xs.reduce((s, t) => s + t.fare.totalFare, 0);
  const total = sum(done);
  const cash = sum(done.filter((t) => t.paymentMethod === 'CASH'));
  const km = done.reduce((s, t) => s + (t.fare.distanceKm ?? 0), 0);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i)); return d; });
  const perDay = days.map((d) => sum(trips.filter((t) => t.status === 'COMPLETED' && new Date(t.updatedAt).toDateString() === d.toDateString())));
  const max = Math.max(1, ...perDay);
  return (
    <div className="d-earnings">
      <Segmented value={period} onChange={setPeriod}
                 options={[{ value: 'today', label: 'Today' }, { value: 'week', label: '7 days' }, { value: 'month', label: '30 days' }]} />
      <div className="d-earn-total"><small>Earnings</small><strong>{fmtMoney(total)}</strong>
        <span className="d-muted">{done.length} ride{done.length === 1 ? '' : 's'} · {km.toFixed(1)} km{done.length ? ` · ${fmtMoney(total / done.length)} per ride` : ''}</span></div>
      <div className="d-facts">
        <div><small>Cash collected</small><b>{fmtMoney(cash)}</b></div>
        <div><small>UPI</small><b>{fmtMoney(total - cash)}</b></div>
        <div><small>Rides</small><b>{done.length}</b></div>
      </div>
      <div className="d-week" aria-label="Earnings over the last 7 days">
        {days.map((d, i) => (
          <div key={d.toISOString()} title={`${d.toDateString()}: ${fmtMoney(perDay[i])}`}>
            <span className="d-week-bar" style={{ height: `${Math.max(3, (perDay[i] / max) * 100)}%` }} />
            <small>{d.toLocaleDateString('en-IN', { weekday: 'narrow' })}</small>
          </div>
        ))}
      </div>
      <div>
        <div className="d-label-row">Completed rides</div>
        {!done.length ? <p className="d-muted">No completed rides in this period yet.</p> : (
          <ul className="d-earn-list">
            {done.map((t) => (
              <li key={t.id}>
                <div><b>{placeName(t.pickup)} to {placeName(t.dropoff)}</b>
                  <span>{fmtDate(t.updatedAt)}, {fmtTime(t.updatedAt)} · {t.paymentMethod === 'UPI' ? 'UPI' : 'Cash'}{t.rating ? ` · rated ${t.rating}` : ''}</span></div>
                <strong>{fmtMoney(t.fare.totalFare)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
