// Line icons (24x24, 1.8 stroke, round joins) used across all three portals instead of emoji or text glyphs.
// Kept as SVG markup strings so the same set works in React and in Leaflet controls (plain DOM).

const P: Record<string, string> = {
  pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  navigation: '<path d="M3 11l18-8-8 18-2-8z"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.3c2.1.7 3.5 2.8 3.5 5.7"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9.5v5M18 9.5v5"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2"/><path d="M11 18h2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16 9.7"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  minusCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  alert: '<path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2.2-2.4 3.7M12 17v.3"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.3-7.5 9.5-4.3-1.2-7.5-4.9-7.5-9.5V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  map: '<path d="M9 4L3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".8"/><circle cx="4.5" cy="12" r=".8"/><circle cx="4.5" cy="18" r=".8"/>',
  server: '<rect x="3.5" y="4" width="17" height="7" rx="1.5"/><rect x="3.5" y="13" width="17" height="7" rx="1.5"/><path d="M7.5 7.5h.01M7.5 16.5h.01"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><rect x="4" y="8" width="16.5" height="11" rx="2"/><path d="M16 13.5h.01"/>',
  power: '<path d="M12 3v8"/><path d="M6.6 6.6a8 8 0 1 0 10.8 0"/>',
  car: '<path d="M5 16V11.5L7 6.8A2 2 0 0 1 8.9 5.5h6.2A2 2 0 0 1 17 6.8l2 4.7V16"/><path d="M3.5 16h17v2.5H3.5z"/><path d="M5 11.5h14"/><circle cx="7.5" cy="18.5" r="1.5"/><circle cx="16.5" cy="18.5" r="1.5"/>',
  train: '<rect x="5" y="3" width="14" height="13" rx="3"/><path d="M5 10h14M9 16l-2 4M15 16l2 4M8.5 13h.01M15.5 13h.01"/>',
  bus: '<rect x="4.5" y="3" width="15" height="14" rx="2.5"/><path d="M4.5 10h15M7.5 17v3M16.5 17v3M8 13.5h.01M16 13.5h.01"/>',
  plane: '<path d="M10.5 13.5L3 11l1.2-1.6 7.3.6 4.2-5.4c.8-1 2.6-.9 2.9.3.2.7-.1 1.3-.6 1.8L13.6 11l.6 7.3L12.6 19.5l-2.1-6z"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10.5 21v-3h3v3"/>',
  city: '<path d="M3 21h18M5 21V9l5-3v15M10 21V3h9v18"/><path d="M13 7h3M13 11h3M13 15h3"/>',
  home: '<path d="M4 10.5L12 4l8 6.5V20H4z"/><path d="M10 20v-5.5h4V20"/>',
  bag: '<path d="M5 8h14l-1 12.5H6z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>',
  food: '<path d="M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10"/><path d="M17 21V3c-2 1.4-3 3.7-3 7v3h3"/>',
  cup: '<path d="M4.5 8h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z"/><path d="M16.5 10h1.5a2.5 2.5 0 0 1 0 5h-1.8"/><path d="M8 3.5v2M11.5 3.5v2"/>',
  bed: '<path d="M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6"/><circle cx="7" cy="11" r="2"/>',
  landmark: '<path d="M3 20h18M4.5 9.5h15M12 3l8 5H4z"/><path d="M6.5 10v7.5M10 10v7.5M14 10v7.5M17.5 10v7.5"/>',
  health: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M12 8v8M8 12h8"/>',
  school: '<path d="M2.5 9L12 4.5 21.5 9 12 13.5z"/><path d="M6.5 11v5c1.5 1.6 3.4 2.5 5.5 2.5s4-.9 5.5-2.5v-5M21.5 9v5"/>',
  tree: '<path d="M12 21v-5"/><path d="M12 3l6 8h-3l4 5H5l4-5H6z"/>',
  fuel: '<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10"/><path d="M14 8h2a2 2 0 0 1 2 2v6a1.5 1.5 0 0 0 3 0V8.5L18.5 6"/>',
  parking: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M9.5 17V7.5h3.3a2.8 2.8 0 0 1 0 5.6H9.5"/>',
  bank: '<path d="M3 20h18M4.5 9.5h15M12 3l8.5 4.5h-17z"/><path d="M6.5 10v7.5M12 10v7.5M17.5 10v7.5"/>',
  camera: '<path d="M4 8h3.5L9 5.5h6L16.5 8H20a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  stadium: '<ellipse cx="12" cy="9" rx="9" ry="3.5"/><path d="M3 9v6c0 1.9 4 3.5 9 3.5s9-1.6 9-3.5V9"/>',
  road: '<path d="M8 3L5 21M16 3l3 18M12 4v3M12 10.5v3M12 17v3"/>',
  area: '<path d="M4 7l5-3 6 3 5-3v13l-5 3-6-3-5 3z" stroke-dasharray="0"/><circle cx="12" cy="11.5" r="2"/>',
};

export type IconName = keyof typeof P;

/** SVG markup for plain-DOM uses (Leaflet controls and markers). */
export function iconSvg(name: IconName, size = 18, extra = ''): string {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${P[name]}</svg>`;
}

export function Icon({ name, size = 18, filled = false, className = '', title }: {
  name: IconName; size?: number; filled?: boolean; className?: string; title?: string;
}) {
  return (
    <svg className={`ico ${className}`} width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
         stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"
         aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} aria-label={title}
         dangerouslySetInnerHTML={{ __html: P[name] }} />
  );
}

/** Brand mark: a route between two stops inside a rounded square. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--brand)" />
      <path d="M10 22.5h7.5a3.5 3.5 0 0 0 0-7h-3a3.5 3.5 0 0 1 0-7H22" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="9" cy="22.5" r="2.4" fill="#fff" />
      <circle cx="23" cy="8.5" r="2.4" fill="#fff" />
    </svg>
  );
}

/** Icon for a place kind from OpenStreetMap or a Google place type. */
const KIND: [RegExp, IconName][] = [
  [/airport|aerodrome/, 'plane'],
  [/gas.station|fuel/, 'fuel'],
  [/bus/, 'bus'],
  [/subway|light.rail|metro|train|railway|transit|station$/, 'train'],
  [/mall|store|shop|supermarket|grocery|market/, 'bag'],
  [/cafe|bakery/, 'cup'],
  [/restaurant|food|meal/, 'food'],
  [/hotel|lodging|hostel/, 'bed'],
  [/temple|church|mosque|gurudwara|worship|museum|monument/, 'landmark'],
  [/hospital|doctor|pharmacy|clinic|health/, 'health'],
  [/university|college|school/, 'school'],
  [/park|garden|zoo/, 'tree'],
  [/parking/, 'parking'],
  [/bank|atm/, 'bank'],
  [/tourist|attraction/, 'camera'],
  [/stadium/, 'stadium'],
  [/gym|movie|theater|cinema/, 'building'],
  [/route|road|street$|highway/, 'road'],
  [/premise|office|apartment|commercial|corporate|building/, 'building'],
  [/house|residential|street.address/, 'home'],
  [/city|locality|town/, 'city'],
  [/sublocality|neighborhood|village|suburb|area|district/, 'area'],
];
export const placeIcon = (kind: string | null | undefined): IconName => {
  const k = (kind ?? '').toLowerCase().replace(/_/g, ' ');
  return KIND.find(([re]) => re.test(k))?.[1] ?? 'pin';
};
