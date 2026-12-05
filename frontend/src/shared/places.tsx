import { useEffect, useRef, useState } from 'react';
import { api, type GeoPoint, type Place } from './api';
import { placeName } from './geo';

// Address search and pin addresses for anywhere in India (Google Maps or OpenStreetMap, via pricing-service).

export const toPoint = (p: Place): GeoPoint =>
  ({ lat: p.lat!, lon: p.lon!, label: p.name, address: p.address, city: p.city });

/** The exact location of a suggestion: Google suggestions are looked up when picked. */
async function locate(p: Place, session: string): Promise<GeoPoint> {
  if (p.lat != null && p.lon != null) return toPoint(p);
  if (!p.id) throw new Error('That place has no location');
  const d = await api.placeDetails(p.id, session);
  return { ...toPoint(d), label: p.name || d.name };
}

const newSession = () =>
  (crypto.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);

const reverseCache = new Map<string, Promise<GeoPoint>>();
const nearbyCache = new Map<string, Promise<Place[]>>();

/** Google places around a point (~150 m grid), nearest first; empty without Google. */
function placesAround(p: GeoPoint): Promise<Place[]> {
  const k = `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;
  let hit = nearbyCache.get(k);
  if (!hit) {
    hit = api.nearbyPlaces(p, 12).catch(() => { nearbyCache.delete(k); return [] as Place[]; });
    nearbyCache.set(k, hit);
  }
  return hit;
}

/** The exact point with the address the geocoder finds there ("12, MG Road" …). Never moves the point. */
export function describe(p: GeoPoint): Promise<GeoPoint> {
  const k = `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  let hit = reverseCache.get(k);
  if (!hit) {
    hit = api.reverse(p)
      .then((r) => ({ lat: p.lat, lon: p.lon, label: r.name, address: r.address, city: r.city }))
      .catch(() => ({ lat: p.lat, lon: p.lon, label: null, address: null, city: null }));
    reverseCache.set(k, hit);
  }
  return hit;
}

/** Address of a moving point (a driver), looked up at most once per ~100 m. */
export function useAddress(p: GeoPoint | null | undefined) {
  const [addr, setAddr] = useState<GeoPoint>();
  const k = p ? `${p.lat.toFixed(3)},${p.lon.toFixed(3)}` : '';
  useEffect(() => {
    if (!p) return;
    let alive = true;
    void describe({ lat: Number(p.lat.toFixed(3)), lon: Number(p.lon.toFixed(3)) }).then((a) => { if (alive) setAddr(a); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);
  return addr;
}

const KIND_ICON: Record<string, string> = {
  station: '🚉', railway: '🚉', 'bus station': '🚌', bus_stop: '🚌', aerodrome: '✈️', airport: '✈️', city: '🏙️',
  town: '🏘️', village: '🏡', hospital: '🏥', university: '🎓', college: '🎓', school: '🏫', mall: '🛍️',
  restaurant: '🍽️', hotel: '🏨', place_of_worship: '🛕', park: '🌳', house: '🏠', residential: '🏠',
  // Google place types
  'train station': '🚉', 'transit station': '🚉', 'subway station': '🚇', 'light rail station': '🚇',
  'shopping mall': '🛍️', 'supermarket': '🛒', 'grocery store': '🛒', 'store': '🛍️', 'cafe': '☕', 'bakery': '🥐',
  'lodging': '🏨', 'hindu temple': '🛕', 'church': '⛪', 'mosque': '🕌', 'gurudwara': '🛕', 'tourist attraction': '📸',
  'museum': '🏛️', 'bank': '🏦', 'atm': '🏧', 'pharmacy': '💊', 'doctor': '🩺', 'gym': '🏋️', 'movie theater': '🎬',
  'gas station': '⛽', 'parking': '🅿️', 'route': '🛣️', 'street address': '🏠', 'premise': '🏢', 'apartment complex': '🏢',
  'corporate office': '🏢', 'sublocality': '🏘️', 'sublocality level 1': '🏘️', 'locality': '🏙️', 'neighborhood': '🏘️',
  'stadium': '🏟️', 'zoo': '🦁', 'bus stop': '🚌',
};
const iconFor = (kind: string) => KIND_ICON[kind] ?? KIND_ICON[kind.replace(/ /g, '_')] ?? KIND_ICON[kind.replace(/_/g, ' ')] ?? '📍';

/**
 * "Where to?" box: type any address, landmark, station or area in India and pick from suggestions.
 * Results near `near` (the pickup, or where the user is) come first.
 */
export function PlaceSearch({ value, placeholder, near, onPick, onFocus, className = '', autoFocus, extra }: {
  value: GeoPoint | null; placeholder: string; near?: GeoPoint | null; onPick: (p: GeoPoint) => void;
  onFocus?: () => void; className?: string; autoFocus?: boolean; extra?: React.ReactNode;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Place[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [hi, setHi] = useState(0);
  const [around, setAround] = useState<Place[]>([]);
  const seq = useRef(0);
  // One search session per use of the box (typing + the pick), which Google bills as a single search.
  const session = useRef(newSession());

  // Before anything is typed: the places around `near`, to pick from straight away.
  useEffect(() => {
    if (!open || !near) return;
    let alive = true;
    void placesAround(near).then((r) => { if (alive) setAround(r); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, near?.lat, near?.lon]);

  useEffect(() => {
    const q = text.trim();
    if (!open || q.length < 2) { setResults([]); setError(undefined); return; }
    const id = ++seq.current;
    setBusy(true);
    const t = setTimeout(() => {
      api.searchPlaces(q, near, 15, session.current)
        .then((r) => { if (seq.current === id) { setResults(r); setError(r.length ? undefined : 'No matching place in India'); setHi(0); } })
        .catch((e) => { if (seq.current === id) setError(e instanceof Error ? e.message : String(e)); })
        .finally(() => { if (seq.current === id) setBusy(false); });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, open]);

  const [picking, setPicking] = useState(false);
  const pick = (p: Place) => {
    setPicking(true);
    locate(p, session.current)
      .then((point) => { onPick(point); setOpen(false); setText(''); session.current = newSession(); })
      .catch((e) => { setOpen(true); setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => setPicking(false));
  };

  const typing = text.trim().length >= 2;
  const shown = typing ? results : around;
  const choose = (i: number) => { if (shown[i]) pick(shown[i]); };

  return (
    <div className={`ps ${className}`}>
      <input
        className="ps-input" value={open ? text : value ? placeName(value) : ''} placeholder={placeholder}
        autoFocus={autoFocus} spellCheck={false} autoComplete="off"
        onFocus={(e) => { setOpen(true); setText(''); setHi(0); onFocus?.(); e.currentTarget.select(); }}
        onClick={(e) => { if (!open) { setOpen(true); setText(''); setHi(0); onFocus?.(); e.currentTarget.select(); } }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, shown.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          if (e.key === 'Enter' && shown[hi]) { e.preventDefault(); choose(hi); (e.target as HTMLInputElement).blur(); }
          if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
      {!open && value?.address && <div className="ps-detail">{value.address}</div>}
      {open && (typing || extra || around.length > 0) && (
        <ul className="ps-list" onMouseDown={(e) => e.preventDefault()}>
          {extra && <li className="ps-extra">{extra}</li>}
          {busy && !results.length && typing && <li className="ps-note">Searching…</li>}
          {picking && <li className="ps-note">Finding the exact spot…</li>}
          {typing && !busy && error && <li className="ps-note">{error}</li>}
          {!typing && around.length > 0 && <li className="ps-head">Places nearby</li>}
          {shown.map((p, i) => (
            <li key={p.id ?? `${p.lat},${p.lon},${p.name}`} className={i === hi ? 'on' : ''} onMouseEnter={() => setHi(i)}
                onClick={() => choose(i)}>
              <span className="ps-icon">{iconFor(p.kind)}</span>
              <span className="ps-text"><b>{p.name}</b><small>{p.address}</small></span>
            </li>
          ))}
          {shown.some((p) => p.source === 'google') && (
            <li className="ps-note ps-google"><img src="https://maps.gstatic.com/mapfiles/api-3/images/powered-by-google-on-white3_hdpi.png"
              alt="Powered by Google" height={14} /></li>
          )}
        </ul>
      )}
    </div>
  );
}
