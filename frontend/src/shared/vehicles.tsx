import type { VehicleType } from './api';

export interface VehicleMeta {
  type: VehicleType;
  name: string;
  tagline: string;
  seats: number;
  /** Driver-facing noun. */
  driverNoun: string;
}

/** Order shown to riders: cheapest first, as Indian ride apps do. */
export const VEHICLES: VehicleMeta[] = [
  { type: 'BIKE', name: 'Bike', tagline: 'Beat the traffic', seats: 1, driverNoun: 'Captain' },
  { type: 'AUTO', name: 'Auto', tagline: 'Doorstep pickup, no haggling', seats: 3, driverNoun: 'Auto driver' },
  { type: 'CAB', name: 'Mini', tagline: 'Comfy AC hatchbacks', seats: 4, driverNoun: 'Driver' },
  { type: 'SEDAN', name: 'Prime Sedan', tagline: 'Spacious sedans, top drivers', seats: 4, driverNoun: 'Driver' },
];

export const vehicle = (t: VehicleType) => VEHICLES.find((v) => v.type === t)!;

/** Side-view illustrations used in ride lists and the driver app. Flat, 64x40 viewBox. */
export function VehicleArt({ type, size = 56 }: { type: VehicleType; size?: number }) {
  const h = (size * 40) / 64;
  return (
    <svg className="veh-art" viewBox="0 0 64 40" width={size} height={h} aria-hidden="true">
      {type === 'AUTO' && <>
        {/* Bengaluru auto: green body, yellow top half, black canopy */}
        <path d="M14 10 Q16 5 24 5 H44 Q52 5 54 12 L56 26 H10 L11 16 Q12 11 14 10Z" fill="#1d1d1b" />
        <path d="M11 18 H56 L57 29 H9 Z" fill="#f6c21c" />
        <path d="M9 26 H57 L57 31 Q57 33 55 33 H11 Q9 33 9 31Z" fill="#1f8a4c" />
        <path d="M24 9 H42 V18 H24Z" fill="#cfe7f5" opacity=".9" />
        <path d="M46 9 H50 Q53 10 53 14 V18 H46Z" fill="#cfe7f5" opacity=".9" />
        <circle cx="17" cy="33" r="5" fill="#222" /><circle cx="17" cy="33" r="2" fill="#bbb" />
        <circle cx="50" cy="33" r="5" fill="#222" /><circle cx="50" cy="33" r="2" fill="#bbb" />
      </>}
      {type === 'BIKE' && <>
        <circle cx="14" cy="30" r="7" fill="none" stroke="#222" strokeWidth="3" />
        <circle cx="50" cy="30" r="7" fill="none" stroke="#222" strokeWidth="3" />
        <path d="M14 30 L24 18 H40 L50 30" fill="none" stroke="#444" strokeWidth="3" strokeLinejoin="round" />
        <path d="M22 17 Q30 11 40 15 L38 20 H24Z" fill="#e2482d" />
        <path d="M41 14 L46 8 H51" fill="none" stroke="#222" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M26 21 H38 L35 27 H29Z" fill="#555" />
        <circle cx="30" cy="9" r="4.5" fill="#f6c21c" stroke="#222" strokeWidth="1.5" />
      </>}
      {type === 'CAB' && <>
        <path d="M6 28 Q6 20 12 19 L20 11 Q22 9 26 9 H40 Q45 9 48 13 L53 19 Q58 20 58 26 V30 H6Z" fill="#f4f4f2" stroke="#9a9a96" strokeWidth="1.2" />
        <path d="M22 13 H32 V19 H17Z" fill="#9fc7e0" /><path d="M35 13 H41 Q44 13 46 16 L48 19 H35Z" fill="#9fc7e0" />
        <rect x="6" y="24" width="52" height="3" fill="#f6c21c" />
        <circle cx="17" cy="30" r="5.5" fill="#222" /><circle cx="17" cy="30" r="2.2" fill="#ccc" />
        <circle cx="47" cy="30" r="5.5" fill="#222" /><circle cx="47" cy="30" r="2.2" fill="#ccc" />
      </>}
      {type === 'SEDAN' && <>
        <path d="M2 27 Q2 21 9 20 L18 12 Q21 10 25 10 H39 Q44 10 47 13 L54 20 Q62 21 62 26 V30 H2Z" fill="#2b2f36" />
        <path d="M21 14 H31 V20 H15Z" fill="#9fc7e0" /><path d="M34 14 H40 Q43 14 45 16 L49 20 H34Z" fill="#9fc7e0" />
        <rect x="2" y="24" width="60" height="2" fill="#c9a227" />
        <circle cx="14" cy="30" r="5.5" fill="#111" /><circle cx="14" cy="30" r="2.2" fill="#ccc" />
        <circle cx="50" cy="30" r="5.5" fill="#111" /><circle cx="50" cy="30" r="2.2" fill="#ccc" />
      </>}
    </svg>
  );
}

/** Indian registration plate: white with black characters for private, yellow for commercial taxis. */
export function NumberPlate({ number }: { number: string | null | undefined }) {
  if (!number) return null;
  return <span className="plate">{number}</span>;
}
