import { useEffect, useRef, useState } from 'react';
import { appRole } from './auth';
import { DEMO, SOURCE_URL, appUrl } from './demoMode';

const TIPS = {
  rider: <>Book a ride anywhere in India: simulated drivers accept and drive real roads to you. Open the{' '}
    <a href={appUrl('driver/')} target="_blank" rel="noreferrer">partner app</a> in another tab to drive yourself, or the{' '}
    <a href={appUrl('admin/')} target="_blank" rel="noreferrer">operations console</a> (password <b>demo</b>).</>,
  driver: <>Go on duty and simulated travellers nearby send you ride requests (their OTP is <b>1234</b>). Accept, then press{' '}
    <b>Navigate (demo drive)</b> for heading-up live navigation.</>,
  admin: <>Password <b>demo</b>. Book rides in the <a href={appUrl()} target="_blank" rel="noreferrer">traveller app</a> and
    watch them here.</>,
};

/**
 * Only in the portfolio demo build: says what this is (the real system is Spring Boot microservices; here the
 * backend is simulated in the browser) and how to try it. Collapses to a small chip.
 */
export function DemoBanner() {
  const [open, setOpen] = useState(() => sessionStorage.getItem('safar.demo.banner') !== 'closed');
  const ref = useRef<HTMLElement>(null);
  const toggle = (v: boolean) => { setOpen(v); sessionStorage.setItem('safar.demo.banner', v ? 'open' : 'closed'); };
  // Out of the way as soon as the visitor starts using the app.
  useEffect(() => {
    if (!DEMO || !open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) toggle(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  if (!DEMO) return null;
  if (!open) return <button className="demo-chip" onClick={() => toggle(true)} title="About this demo">Live demo</button>;
  return (
    <aside ref={ref} className="demo-banner" aria-label="About this demo">
      <button className="demo-x" onClick={() => toggle(false)} aria-label="Hide">×</button>
      <b>Live demo</b>
      <p>{TIPS[appRole()]}</p>
      <p className="demo-small">The real system is Spring Boot microservices (Kafka, Redis, gRPC). This demo runs its backend in your
        browser. <a href={SOURCE_URL} target="_blank" rel="noreferrer">Source on GitHub</a></p>
    </aside>
  );
}
