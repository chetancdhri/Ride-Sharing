// Google Map Tiles API (2D tiles) for Leaflet, used when VITE_GOOGLE_MAPS_API_KEY is set.
// Satellite is Google's imagery with its road and label layer on top (like Google Maps' satellite view);
// "streets" is the Google roadmap. Each style needs a tile session, made once and reused until it expires.
// The key is a browser key: restrict it to the Map Tiles API and to your site's address (HTTP referrers).
import { useEffect, useState } from 'react';
import L from 'leaflet';
import { TileLayer, useMap } from 'react-leaflet';

export const GOOGLE_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
const API = 'https://tile.googleapis.com';

type Kind = 'satellite' | 'roadmap';
interface Session { session: string; expiry: number }

const pending = new Map<Kind, Promise<string>>();

/** Drops cached tile sessions (after Google refused its tiles), so the next visit asks for a fresh one. */
export function forgetGoogleSessions() {
  for (const k of ['satellite', 'roadmap']) localStorage.removeItem(`safar.gtiles.${k}`);
}

/** A tile session for this map style, cached in localStorage (sessions last about two weeks). */
function tileSession(kind: Kind): Promise<string> {
  const cacheKey = `safar.gtiles.${kind}`;
  try {
    const s = JSON.parse(localStorage.getItem(cacheKey) ?? 'null') as Session | null;
    if (s && s.expiry * 1000 - Date.now() > 3600_000) return Promise.resolve(s.session);
  } catch { /* make a new one */ }
  let p = pending.get(kind);
  if (!p) {
    p = fetch(`${API}/v1/createSession?key=${encodeURIComponent(GOOGLE_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000), // a slow or blocked Google never leaves the map empty
      body: JSON.stringify({
        mapType: kind, language: 'en-IN', region: 'IN', scale: 'scaleFactor2x', highDpi: true,
        ...(kind === 'satellite' ? { layerTypes: ['layerRoadmap'] } : {}),
      }),
    }).then(async (r) => {
      if (!r.ok) throw new Error(`Google tiles: ${r.status}`);
      const s = await r.json() as { session: string; expiry: string };
      localStorage.setItem(cacheKey, JSON.stringify({ session: s.session, expiry: Number(s.expiry) }));
      return s.session;
    }).finally(() => pending.delete(kind));
    pending.set(kind, p);
  }
  return p;
}

/** 'loading', a session id, or 'failed' (bad key, API not enabled, quota): then the app uses its other maps. */
export function useGoogleSession(kind: Kind) {
  const [state, setState] = useState<string>(GOOGLE_KEY ? 'loading' : 'failed');
  useEffect(() => {
    if (!GOOGLE_KEY) return;
    let alive = true;
    setState('loading');
    tileSession(kind)
      .then((s) => { if (alive) setState(s); })
      .catch((e) => { console.warn('Google Map Tiles unavailable, using the default maps:', e); if (alive) setState('failed'); });
    return () => { alive = false; };
  }, [kind]);
  return state;
}

export function GoogleTiles({ kind, session, eventHandlers }: {
  kind: Kind; session: string; eventHandlers?: L.LeafletEventHandlerFnMap;
}) {
  return (
    <>
      <TileLayer
        eventHandlers={eventHandlers}
        key={`g-${kind}`}
        url={`${API}/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}&key=${encodeURIComponent(GOOGLE_KEY)}`}
        maxNativeZoom={kind === 'satellite' ? 21 : 22} maxZoom={21} tileSize={256}
      />
      <GoogleAttribution session={session} />
      <GoogleLogo dark={kind === 'satellite'} />
    </>
  );
}

/** Google requires the data providers' copyright for the visible area; it is fetched as the map moves. */
function GoogleAttribution({ session }: { session: string }) {
  const map = useMap();
  useEffect(() => {
    let shown = '';
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const b = map.getBounds();
        const q = new URLSearchParams({
          session, key: GOOGLE_KEY, zoom: String(Math.round(map.getZoom())),
          north: String(b.getNorth()), south: String(b.getSouth()), east: String(b.getEast()), west: String(b.getWest()),
        });
        try {
          const r = await fetch(`${API}/tile/v1/viewport?${q}`);
          const text = r.ok ? ((await r.json()) as { copyright?: string }).copyright ?? '' : '';
          const next = `Map data ${escapeHtml(text || '© Google')}`;
          if (next !== shown) {
            if (shown) map.attributionControl.removeAttribution(shown);
            map.attributionControl.addAttribution(next);
            shown = next;
          }
        } catch { /* keep the last one */ }
      }, 400);
    };
    update();
    map.on('moveend', update);
    return () => {
      window.clearTimeout(timer);
      map.off('moveend', update);
      if (shown) map.attributionControl.removeAttribution(shown);
    };
  }, [map, session]);
  return null;
}

function GoogleLogo({ dark }: { dark: boolean }) {
  const map = useMap();
  useEffect(() => {
    const Logo = L.Control.extend({
      onAdd() {
        const img = L.DomUtil.create('img', 'map-google-logo') as HTMLImageElement;
        img.src = `https://maps.gstatic.com/mapfiles/api-3/images/google_${dark ? 'white' : 'gray'}5_hdpi.png`;
        img.alt = 'Google';
        img.height = 18;
        return img;
      },
    });
    const c = new Logo({ position: 'bottomleft' }).addTo(map);
    return () => { c.remove(); };
  }, [map, dark]);
  return null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
