// Typed client for the four services. Paths are relative: the dev server / nginx routes each prefix.
// Every call carries the signed-in person's login token; a 401 means it expired or was revoked, so sign out.
import { getSession, signOut, type Session } from './auth';
import { DEMO } from './demoMode';

export type VehicleType = 'BIKE' | 'AUTO' | 'CAB' | 'SEDAN';
export type PaymentMethod = 'CASH' | 'UPI';
export type TripStatus =
  | 'REQUESTED' | 'DRIVER_ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_DRIVER_FOUND';
export type DriverStatus = 'AVAILABLE' | 'BUSY' | 'OFFLINE';

/** A point; `label` is what people call it ("Pune Junction"), `address` and `city` come from the geocoder. */
export interface GeoPoint { lat: number; lon: number; label?: string | null; address?: string | null; city?: string | null }

/**
 * A place in India: from Google Maps (when a key is configured), the OpenStreetMap geocoder, or the built-in city
 * list when both are offline. Google search suggestions have no coordinates yet: `api.placeDetails(id)` gives them.
 */
export interface Place {
  name: string; address: string; city: string | null; state: string | null; lat: number | null; lon: number | null;
  kind: string; source: 'google' | 'osm' | 'offline'; id?: string | null;
}

export interface City { name: string; state: string; lat: number; lon: number }

export interface FareQuote {
  totalFare: number; currency: string; surgeMultiplier: number;
  distanceKm: number; durationMinutes: number; estimated: boolean;
}

export interface Trip {
  id: string; riderId: string; vehicleType: VehicleType;
  pickup: GeoPoint; dropoff: GeoPoint; status: TripStatus; fare: FareQuote;
  paymentMethod: PaymentMethod;
  /** Only present in the rider-facing view; the driver must ask the rider for it. */
  otp: string | null;
  driverId: string | null; pickupEtaMinutes: number | null;
  /** NO_DRIVERS_AVAILABLE, LOCATION_SERVICE_UNAVAILABLE, MATCH_TIMEOUT, RIDER_CANCELLED, RIDER_NO_SHOW or SUPPORT_CANCELLED */
  failureReason: string | null;
  /** Stars (1-5) the rider gave after the ride. */
  rating: number | null;
  /** While REQUESTED: the driver the ride is offered to, who has until expiresAt to accept. */
  offer: { driverId: string; distanceKm: number; etaMinutes: number; expiresAt: string; attempt: number } | null;
  createdAt: string; updatedAt: string; version: number;
}

export interface Quote {
  quoteId: string; vehicleType: VehicleType; zone: string; surgeMultiplier: number;
  distanceKm: number; durationMinutes: number; baseFare: number; totalFare: number;
  currency: string; expiresAt: string; routeSource?: 'road' | 'estimate';
}

/** A drivable route from the routing engine; "estimate" is a straight line when the engine is unreachable. */
export interface RoadRoute {
  distanceKm: number; durationMinutes: number; points: [number, number][]; source: 'road' | 'estimate';
  /** Turn-by-turn manoeuvres (where the routing engine gives them), in driving order. */
  steps?: RouteStep[];
}

/** One manoeuvre: where it happens, a short kind (turn-left, roundabout-right, arrive…) and the spoken text. */
export interface RouteStep {
  lat: number; lon: number; maneuver: string; instruction: string; road: string; distanceMeters: number;
}

export interface DriverView {
  driverId: string; vehicleType: VehicleType; status: DriverStatus; latitude: number; longitude: number;
  rating: number; lastSeen: string; currentTrip: string | null; stale: boolean;
  name: string | null; vehicleNumber: string | null;
}

export interface NearbyDriver {
  driverId: string; latitude: number; longitude: number; distanceKm: number; rating: number;
  vehicleType: VehicleType;
}

export interface ZoneStats {
  zone: string; vehicleType: VehicleType; geohash: string; demand: number; supply: number;
  surgeMultiplier: number; computedAt: string;
}

export type ServiceName = 'trip' | 'location' | 'pricing' | 'matching';

export interface BreakerState {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' | 'DISABLED' | 'FORCED_OPEN' | 'METRICS_ONLY';
  failureRate: string; slowCallRate: string; bufferedCalls: number; failedCalls: number;
  notPermittedCalls: number;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const serviceOf = (path: string) =>
  path.includes('/trips') ? 'The trip service' : path.includes('/drivers') ? 'The location service'
    : path.includes('/pricing') || path.includes('/routes') || path.includes('/places') ? 'The pricing service' : 'A Safar service';

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const token = getSession()?.token;
  if (DEMO) return demoHttp<T>(path, init, token);
  try {
    res = await fetch(path, {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiError('Cannot reach Safar. Is ./run.sh still running?', 0);
  }
  const text = await res.text();
  let body: any;
  try { body = text ? JSON.parse(text) : undefined; } catch { body = undefined; }
  if (!res.ok) {
    // The dev proxy answers 500/502/504 with no JSON when a service is down.
    if (res.status === 401 && token && !path.startsWith('/api/v1/auth')) signOut();
    if (res.status >= 500 && !body) throw new ApiError(`${serviceOf(path)} is not running. Restart ./run.sh.`, res.status);
    throw new ApiError(body?.detail ?? body?.message ?? body?.title ?? body?.error ?? `${res.status} ${res.statusText}`, res.status);
  }
  return body as T;
}

/** The portfolio demo build answers every call in the browser (src/demo); see README, "Live demo". */
async function demoHttp<T>(path: string, init: RequestInit | undefined, token: string | undefined): Promise<T> {
  const { demoRequest } = await import('../demo/server');
  try {
    return await demoRequest(path, init, token) as T;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && token && !path.startsWith('/api/v1/auth')) signOut();
    throw e instanceof ApiError ? e : new ApiError(e instanceof Error ? e.message : String(e), 500);
  }
}

const qs = (params: Record<string, string | number | boolean | undefined | null>) =>
  new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]),
  ).toString();

export interface CodeSent { expiresInSeconds: number; devOtp: string | null }
type Issued = Pick<Session, 'token' | 'subject' | 'roles' | 'expiresAt'>;

export const auth = {
  /** Texts a 6-digit login code (in dev mode, with no SMS gateway, the code comes back in the reply). */
  sendCode: (phone: string, role: 'RIDER' | 'DRIVER') =>
    http<CodeSent>('/api/v1/auth/otp', { method: 'POST', body: JSON.stringify({ phone, role }) }),
  /** acceptTerms: the person ticked the Terms of Service and Privacy Policy box (the server requires it). */
  verify: (phone: string, role: 'RIDER' | 'DRIVER', otp: string, name: string | undefined, acceptTerms: boolean) =>
    http<Issued>('/api/v1/auth/verify', { method: 'POST', body: JSON.stringify({ phone, role, otp, name, acceptTerms }) }),
  admin: (password: string) =>
    http<Issued>('/api/v1/auth/admin', { method: 'POST', body: JSON.stringify({ password }) }),
};

/** Signs this login out on the server too (the token stops working everywhere), then in this browser. */
export async function logOut() {
  try {
    if (getSession()) await http<void>('/api/v1/auth/logout', { method: 'POST' });
  } catch {
    // already expired or offline: forgetting it locally is what matters
  } finally {
    signOut();
  }
}

export interface Legal {
  operator: string; address: string | null; supportEmail: string | null; grievanceName: string | null;
  grievanceEmail: string | null; grievancePhone: string | null; jurisdiction: string | null;
  retentionDays: number; policyVersion: string;
}

export interface AuditEntry { at: string; actor: string; action: string; target: string | null; detail: string | null; ip: string | null }

export const api = {
  legal: () => http<Legal>('/api/v1/legal'),
  /** Everything Safar holds about the signed-in person (JSON). */
  myData: () => http<Record<string, unknown>>('/api/v1/me/data'),
  /** Deletes the signed-in person's account; their logins stop working. */
  deleteAccount: () => http<void>('/api/v1/me', { method: 'DELETE' }),
  /** Partners: removes the partner profile (vehicle, position, rating) first. */
  deletePartnerProfile: (id: string) => http<void>(`/api/v1/drivers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Admin: sign-ins, support actions and account deletions, newest first. */
  audit: (limit = 300) => http<AuditEntry[]>(`/api/v1/admin/audit?${qs({ limit })}`),

  quote: (type: VehicleType, p: GeoPoint, d: GeoPoint) =>
    http<Quote>(`/api/v1/pricing/quote?${qs({
      pickupLat: p.lat, pickupLon: p.lon, dropoffLat: d.lat, dropoffLon: d.lon, vehicleType: type,
    })}`),
  /** `heading` (degrees, 0 = north) is the way the vehicle faces, so the route starts in that direction. */
  route: (from: GeoPoint, to: GeoPoint, heading?: number | null) =>
    http<RoadRoute>(`/api/v1/routes?${qs({ fromLat: from.lat, fromLon: from.lon, toLat: to.lat, toLon: to.lon,
      heading: heading == null ? undefined : Math.round(((heading % 360) + 360) % 360) })}`),
  searchPlaces: (q: string, near?: GeoPoint | null, limit = 6, session?: string) =>
    http<Place[]>(`/api/v1/places?${qs({ q, lat: near?.lat, lon: near?.lon, limit, session })}`),
  nearbyPlaces: (p: GeoPoint, limit = 12) =>
    http<Place[]>(`/api/v1/places/nearby?${qs({ lat: p.lat, lon: p.lon, limit })}`),
  placeDetails: (id: string, session?: string) => http<Place>(`/api/v1/places/details?${qs({ id, session })}`),
  reverse: (p: GeoPoint) => http<Place>(`/api/v1/places/reverse?${qs({ lat: p.lat, lon: p.lon })}`),
  cities: () => http<City[]>('/api/v1/places/cities'),
  surgeZones: () => http<ZoneStats[]>('/api/v1/pricing/zones'),

  requestTrip: (body: { riderId?: string; vehicleType: VehicleType; pickup: GeoPoint; dropoff: GeoPoint; paymentMethod: PaymentMethod }) =>
    http<Trip>('/api/v1/trips', { method: 'POST', body: JSON.stringify(body) }),
  trip: (id: string) => http<Trip>(`/api/v1/trips/${id}`),
  trips: (f: { riderId?: string; driverId?: string; active?: boolean; limit?: number } = {}) =>
    http<Trip[]>(`/api/v1/trips?${qs(f)}`),
  tripAction: (id: string, action: 'complete' | 'cancel') =>
    http<Trip>(`/api/v1/trips/${id}/${action}`, { method: 'POST' }),
  /** Ride requests currently offered to this driver. */
  offers: (driverId: string) => http<Trip[]>(`/api/v1/trips?${qs({ offeredTo: driverId })}`),
  acceptRide: (id: string, driverId: string) =>
    http<Trip>(`/api/v1/trips/${id}/accept`, { method: 'POST', body: JSON.stringify({ driverId }) }),
  declineRide: (id: string, driverId: string) =>
    http<Trip>(`/api/v1/trips/${id}/decline`, { method: 'POST', body: JSON.stringify({ driverId }) }),
  /** The assigned driver reports that the rider never came to the pickup. */
  reportNoShow: (id: string, driverId: string) =>
    http<Trip>(`/api/v1/trips/${id}/cancel`, { method: 'POST', body: JSON.stringify({ driverId }) }),
  rateTrip: (id: string, stars: number) =>
    http<Trip>(`/api/v1/trips/${id}/rating`, { method: 'POST', body: JSON.stringify({ stars }) }),
  /** Driver enters the rider's 4-digit OTP; 422 if it is wrong. */
  startTrip: (id: string, otp: string) =>
    http<Trip>(`/api/v1/trips/${id}/start`, { method: 'POST', body: JSON.stringify({ otp }) }),

  drivers: () => http<DriverView[]>('/api/v1/drivers'),
  /** A partner's own profile (and operations'). */
  driver: (id: string) => http<DriverView>(`/api/v1/drivers/${encodeURIComponent(id)}`),
  /** The partner of the rider's trip: name, vehicle, rating, and the position while the ride is on. */
  driverForTrip: (tripId: string) => http<DriverView>(`/api/v1/drivers/for-trip/${encodeURIComponent(tripId)}`),
  nearby: (p: GeoPoint, radiusKm: number, type: VehicleType, limit = 30) =>
    http<NearbyDriver[]>(`/api/v1/drivers/nearby?${qs({ lat: p.lat, lon: p.lon, radiusKm, vehicleType: type, limit })}`),
  ping: (id: string, p: GeoPoint, type: VehicleType, profile: { rating?: number; name?: string; vehicleNumber?: string } = {}) =>
    http<{ status: DriverStatus }>(`/api/v1/drivers/${encodeURIComponent(id)}/location`, {
      method: 'PUT', body: JSON.stringify({ latitude: p.lat, longitude: p.lon, vehicleType: type, ...profile }),
    }),
  setStatus: (id: string, status: DriverStatus) =>
    http<void>(`/api/v1/drivers/${encodeURIComponent(id)}/status`, { method: 'PUT', body: JSON.stringify({ status }) }),

  /** Admin: partners who may not go on duty. */
  suspendedDrivers: () => http<string[]>('/api/v1/drivers/suspended'),
  suspendDriver: (id: string) =>
    http<void>(`/api/v1/drivers/${encodeURIComponent(id)}/suspension`, { method: 'PUT' }),
  reinstateDriver: (id: string) =>
    http<void>(`/api/v1/drivers/${encodeURIComponent(id)}/suspension`, { method: 'DELETE' }),

  /** Actuator health returns 503 with a body when DOWN, so read the body either way. */
  health: async (svc: ServiceName): Promise<string> => {
    if (DEMO) return (await http<{ status: string }>(`/svc/${svc}/actuator/health`)).status;
    try {
      const res = await fetch(`/svc/${svc}/actuator/health`);
      const body = await res.json().catch(() => ({}));
      return body.status ?? (res.ok ? 'UP' : 'DOWN');
    } catch {
      return 'DOWN';
    }
  },
  /** Admin only. */
  breakers: (svc: ServiceName) =>
    http<{ circuitBreakers: Record<string, BreakerState> }>(`/svc/${svc}/actuator/circuitbreakers`),
};
