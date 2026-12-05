# Ride-Sharing / Food-Delivery Platform

A full-stack ride-hailing and food-delivery platform.
- **Backend:** four Spring Boot 3 / Java 21 microservices. They use Redis GEO for driver geo-indexing,
  gRPC and REST for synchronous calls, Kafka for events, and Resilience4j to keep working when a dependency fails.
- **Frontend:** a React + TypeScript web app with three views (rider, driver, operations) and a built-in fleet simulator.

```
        web app (React): rider view · driver view · ops dashboard · fleet simulator
              nginx / Vite route /api/v1/trips, /drivers, /pricing and /svc/<name>/actuator
                           │ REST                                     │ REST (location pings, status)
                           ▼                                          ▼
 ┌───────────────────────────────┐   REST + CB/Retry   ┌──────────────────────────┐
 │ trip-service :8080            │ ──────────────────▶ │ pricing-service :8082    │
 │ trip/order API, state machine │   (fallback fare)   │ fare quotes, surge engine│
 └───────────────────────────────┘                     └──────────────────────────┘
        │ ride.requested   ▲ ride.matched / match-failed       ▲ ride.requested (demand)
        │ trip.ended       │                                    │ driver.location (supply)
        ▼                  │                                    │
 ═══════════════════════════════ Kafka ═════════════════════════════════════════
        │ ride.requested   ▲                     │ ride.matched, trip.ended    ▲ driver.location
        ▼                  │                     ▼                             │
 ┌───────────────────────────────┐  gRPC + CB/Retry  ┌──────────────────────────────┐
 │ matching-service :8083        │ ────────────────▶ │ location-service :8081/:9090 │
 │ ranking, Redis reservations   │  FindNearbyDrivers│ Redis GEO index, heartbeats  │
 └───────────────────────────────┘                   └──────────────────────────────┘
                     └──────────────────── Redis ───────────────────┘
```

| Service | Owns | Talks to |
|---|---|---|
| **location-service** | Driver geo-index (`GEOADD`/`GEOSEARCH`), heartbeats, availability | Serves gRPC `FindNearbyDrivers`. Publishes `driver.location`. Consumes `ride.matched`, `trip.ended` |
| **pricing-service** | Fare tariffs, per-zone demand/supply windows, surge multipliers | Serves REST quotes. Consumes `ride.requested`, `driver.location` |
| **matching-service** | Driver ranking, reservation locks, match idempotency | gRPC to location. Consumes `ride.requested`, `trip.ended`. Publishes `ride.matched` / `ride.match-failed` |
| **trip-service** | Trip/order lifecycle (rider-facing API) | REST to pricing. Publishes `ride.requested`, `trip.ended`. Consumes match results |
| **common** | `location.proto`, event records, topic names, geohash, shared Kafka error handling | — |

Rides and deliveries use the same pipeline. A `DELIVERY` trip's pickup is the restaurant, its
dropoff is the customer, and it defaults to a `BIKE` courier. Vehicle types have separate geo
indexes and separate surge zones, because cars can't absorb courier demand.

## Web app (`frontend/`)

| View | What you can do |
|---|---|
| **Ride & order** (`/`) | Pick pickup and destination on the map (or from presets) and get a live quote with a surge badge. Request a ride (car) or place a food order (bike courier). Watch the timeline and the driver's live position until arrival. Cancel, and see recent trips. A fallback fare is flagged as *estimated*. |
| **Drive** (`/driver`) | Choose any driver or put a new one online, go online or offline, and click the map to move. See the current job and start, complete or cancel it. Shows earnings. |
| **Operations** (`/ops`) | KPI tiles; health of all 4 services and live **circuit-breaker** state (closed, half-open or open, with failure rate and short-circuited calls). A map of every driver by status and a **surge heatmap** by geohash zone, with tables of zones, trips and drivers. Fleet-simulator controls and a **demand-spike** button. |

**Fleet simulator.** The browser stands in for the driver apps. Every 2s it pings each simulated driver's
location through the public API, and idle drivers cruise around. On autopilot, assigned drivers drive to the
pickup, start the trip, drive to the drop-off and complete it, with time compressed so a trip takes about 30s.
That makes the whole platform observable without any phones. It is on by default, and you can toggle it in the top bar.

Map: Leaflet with CARTO/OpenStreetMap tiles; a plain grid shows if tiles can't load. To use your own CARTO key
(Voyager style), put `VITE_CARTO_API_KEY=...` in `frontend/.env.local` (git-ignored; see `.env.example`), or
`export CARTO_API_KEY=...` before `docker compose up --build`. Without a key the public tiles are used.
Colour rules: driver and breaker states use reserved status colours, always paired with a glyph and label;
surge uses a single-hue sequential ramp with a legend.

## Request flow

1. `POST /api/v1/trips`: trip-service fetches a **quote** from pricing over REST, stores the trip as `REQUESTED`,
   publishes `ride.requested` (key = tripId), and returns **202**.
2. matching-service consumes the request and calls location-service over **gRPC** with an **expanding ring**
   (2 → 5 → 10 km). It ranks candidates by `distanceKm + ratingWeight × (5 − rating)` and reserves the best one
   with Redis `SET NX EX`, then publishes `ride.matched`.
3. trip-service moves the trip to `DRIVER_ASSIGNED`. location-service marks the driver `BUSY`,
   removes them from the GEO set, and publishes a supply update. pricing-service sees supply drop.
4. `complete` / `cancel` publishes `trip.ended`. location-service makes the driver available again, and
   matching-service releases the reservation.

## Geo-indexing (location-service)

```
drivers:geo:{CAR|BIKE}  GEO set — AVAILABLE drivers only, so searches skip busy ones
drivers:heartbeat       ZSET driverId → last ping; a scheduled job evicts drivers silent > 60s
driver:{id}             HASH status, vehicleType, lat, lon, rating, lastSeen, currentTrip  (source of truth)
trip-ended:{tripId}     tombstone, so a late ride.matched for a finished trip is ignored
```
`GEOSEARCH … BYRADIUS … ASC COUNT n` over-fetches, then re-checks status and heartbeat against the hash.
So the GEO set only speeds up the search. If it briefly disagrees with the hash during a race,
it can never return a busy or stale driver.

## Surge pricing (pricing-service)

- **Zone** = `vehicleType : geohash(pickup, precision 5)` (≈ 5 km cells).
- **Demand** = `ride.requested` events in the last 5 min. **Supply** = distinct AVAILABLE drivers that pinged in the
  last 2 min. Both are kept in sorted sets scored by timestamp, so a sliding window is a single `ZREMRANGEBYSCORE`.
  `ZADD` keyed by eventId or driverId makes redelivered events harmless.
- A scheduled **surge engine** recomputes every active zone:
  `raw = min(3.0, 1 + 0.5 × (demand/supply − 1))`, with no surge below 3 requests,
  then smooths with an EMA (α = 0.5) and rounds to 0.1 *towards the target*.
- Quotes are an O(1) read of the stored multiplier, so quote traffic never recomputes surge.

## Fault tolerance

| Concern | Mechanism |
|---|---|
| Slow dependency | gRPC **deadline** 800 ms; REST connect/read **timeouts** 300/800 ms |
| Transient failure | `@Retry` with exponential back-off + jitter. Only for `UNAVAILABLE`/`DEADLINE_EXCEEDED`/5xx/IO errors (`GrpcTransientFailure` predicate) |
| Sick dependency | `@CircuitBreaker` (count-based for gRPC, time-based for REST). Opens at 50% failures or 80% slow calls. Half-open probes after 10–15 s |
| Caller bugs | `INVALID_ARGUMENT` / 4xx are **not retried, not counted** by the breaker, and not hidden by a fallback |
| Pricing down | Fallback: local flat-rate fare, surge 1.0, `estimated: true`. Booking keeps working |
| Location down | Matching publishes `ride.match-failed{LOCATION_SERVICE_UNAVAILABLE}`, so the rider gets an answer instead of a hung trip |
| Breaker health | Shown in `/actuator/health`, with `allow-health-indicator-to-fail: false` so an open breaker doesn't get the pod restarted |
| Poison messages | `DefaultErrorHandler`: exponential retries, then `<topic>.DLT`. Malformed JSON goes straight to the DLT |

## Consistency under at-least-once delivery

- **Idempotent consumers**: matching keeps a per-trip result key; reservations are re-entrant for the same trip;
  trip-service ignores a duplicate `ride.matched`.
- **No double assignment**: atomic `SET NX EX` per driver across all matcher threads and replicas. The lock TTL (120 s)
  covers the lag until location-service marks the driver BUSY. The lock is released by owner only, through a Lua compare-and-delete.
- **Cross-topic reordering**: `ride.matched` and `trip.ended` are different topics, so Kafka doesn't order them
  relative to each other. The end-to-end run showed this happen: after a consumer restart, `trip.ended` arrived before `ride.matched` for the same trip.
  Driver transitions are therefore atomic Lua scripts guarded by trip identity. A late `matched` for an ended trip is ignored,
  and a late `ended` for an old trip can't free a driver already on a new one.
- **Cancel vs. match race**: if the rider cancels while matching is in flight, the late `ride.matched` triggers a
  `trip.ended` that hands the driver straight back.
- **Synchronous publish** before the offset is committed (`send().get()`, `acks=all`, idempotent producer).

## Running

**Docker** (recommended):
```bash
docker compose up --build
open http://localhost:3000      # web app
./scripts/demo.sh               # optional API walkthrough, needs curl + jq
```

**Locally** (Redis on 6379 and Kafka on 9092 already running):
```bash
mvn install
for s in location pricing matching trip; do java -jar $s-service/target/$s-service-1.0.0-SNAPSHOT.jar & done
cd frontend && npm install && npm run dev      # http://localhost:5173
```

`mvn test` runs 37 tests. `DriverGeoRepositoryRedisTest` needs a Redis at `REDIS_HOST:REDIS_PORT`
(it uses database 15) and is skipped if none is reachable.

### API sketch

```bash
# Driver app
PUT  :8081/api/v1/drivers/{id}/location   {"latitude":12.976,"longitude":77.607,"vehicleType":"CAR","rating":4.8}
PUT  :8081/api/v1/drivers/{id}/status     {"status":"OFFLINE"}
GET  :8081/api/v1/drivers                 GET :8081/api/v1/drivers/{id}
GET  :8081/api/v1/drivers/nearby?lat=..&lon=..&radiusKm=3&vehicleType=CAR
grpcurl -plaintext -d '{"latitude":12.975,"longitude":77.606,"radius_km":3,"limit":5,"vehicle_type":"CAR"}' \
        localhost:9090 rideshare.location.v1.LocationService/FindNearbyDrivers

# Pricing
GET  :8082/api/v1/pricing/quote?pickupLat=..&pickupLon=..&dropoffLat=..&dropoffLon=..&vehicleType=CAR
GET  :8082/api/v1/pricing/surge?lat=..&lon=..&vehicleType=CAR
GET  :8082/api/v1/pricing/zones           # active zones: demand, supply, multiplier

# Rider / customer
POST :8080/api/v1/trips  {"riderId":"r1","type":"RIDE|DELIVERY","pickup":{"lat":..,"lon":..},"dropoff":{"lat":..,"lon":..}}
GET  :8080/api/v1/trips/{id}             GET :8080/api/v1/trips?riderId=..&driverId=..&active=true
POST :8080/api/v1/trips/{id}/start | complete | cancel

# Ops
GET  :8080/actuator/circuitbreakers     GET :8083/actuator/circuitbreakerevents
```

## What a production version would add

- **Persistence + transactional outbox** for trips (Postgres + Debezium) instead of the in-memory store and the publish-after-save step.
- **Driver offer/accept loop** with a timeout and fallback to the next candidate, instead of auto-assignment. Batch matching over many requests at once (Hungarian / min-cost flow).
- **Push updates** (WebSocket/SSE) instead of the web app polling every 1–2 s.
- An **API gateway / BFF** with auth in front of the services; the web app currently reaches them through a path-routing proxy.
- **Redis Cluster**: hash-tag keys so the multi-key Lua scripts stay in one slot; shard geo indexes by city.
- **Surge engine sharding** or leader election, since every replica recomputes every zone now (safe, but redundant).
- Real routing ETA (OSRM/Valhalla), OpenTelemetry tracing across REST/gRPC/Kafka, authN/Z, rate limiting, schema registry (Avro/Protobuf) for events.
