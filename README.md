# Safar: Indian ride-hailing platform

A full-stack ride-hailing platform for **all of India**: any city, town or village, any address. Travellers book a **Bike taxi,
Auto, Mini or Prime Sedan**, see fares in **₹**, share a **4-digit ride OTP** with the driver, and pay by **Cash or UPI**.
Drivers (partners) have their own app, with duty on/off, OTP-gated ride start and "collect cash" at the drop.
Travellers sign in with their mobile number and rate the driver after the ride.

Like Rapido, Ola and Uber, a booking is **offered to the best nearby driver, who has 20 seconds to accept**; if they
decline or don't answer, the next driver gets it.

## Live demo

**https://chetancdhri.github.io/ride-sharing/** · partner app [/driver/](https://chetancdhri.github.io/ride-sharing/driver/) ·
operations console [/admin/](https://chetancdhri.github.io/ride-sharing/admin/) (password `demo`)

The same three apps, built for GitHub Pages with `VITE_DEMO=1`. There is no server behind it, so the backend runs in the
browser ([`frontend/src/demo`](frontend/src/demo)). It answers the same REST API, plays a dispatcher that offers rides to
the nearest partner with a 20-second window, and simulates a fleet that drives real roads anywhere in India. Maps, road
routes (OSRM) and address search (Photon) come from public OpenStreetMap services. Sign in with any Indian mobile number:
the one-time code is shown on screen. Open the traveller and partner apps in two tabs of the same browser and they play
together: book a ride as a traveller and accept it as the partner. On its own, the partner app gets requests from
simulated travellers (OTP `1234`). Data stays in that browser's localStorage. The real system (Spring Boot
microservices, Kafka, Redis, gRPC) runs with `./run.sh` or deploys with [DEPLOY.md](DEPLOY.md). Every push to `main`
that changes `frontend/` redeploys the demo ([workflow](.github/workflows/pages.yml)).

**Quick start (macOS Intel or Apple Silicon, or Linux; no Docker or Homebrew needed):**
```bash
./run.sh          # first run downloads Java, Maven, Node, Redis and Kafka into ~/.safar (about 10 minutes)
```
Then open <http://localhost:5173/> (traveller), <http://localhost:5173/driver/> (driver) and
<http://localhost:5173/admin/> (admin). Ctrl-C stops everything. See [Running](#running) for details, and
[Troubleshooting](#troubleshooting) if something goes wrong.

**Host it on the internet:** one server, your domain, HTTPS and SMS login codes. Run `./deploy/deploy.sh` on the
server; [DEPLOY.md](DEPLOY.md) walks through everything (domain, SMS provider, Google keys, backups, updates).

**Nothing to install:** on the GitHub page, **Code → Codespaces → Create codespace on main**, then run `./run.sh`
in its terminal; the app opens in a new browser tab.
- **Backend:** four Spring Boot 3 / Java 21 microservices. They use Redis GEO for driver geo-indexing,
  gRPC and REST for synchronous calls, Kafka for events, and Resilience4j to keep working when a dependency fails.
- **Frontend:** three separate React + TypeScript portals: the **traveller app** (`/`), the **partner app for drivers**
  (`/driver/`) and an **admin console** (`/admin/`). Only **registered partners** drive: people who signed up in the partner app with a verified mobile number. An optional demo mode adds simulated drivers.

```
   traveller app (/) · partner app (/driver/) · admin (/admin/) · optional demo fleet (sim/fleet.mjs)
              nginx / Vite route /api/v1/trips, /drivers, /pricing and /svc/<name>/actuator
                           │ REST                                     │ REST (location pings, status)
                           ▼                                          ▼
 ┌───────────────────────────────┐   REST + CB/Retry   ┌──────────────────────────┐
 │ trip-service :8080            │ ──────────────────▶ │ pricing-service :8082    │
 │ trip/order API, state machine │   (fallback fare)   │ fare quotes, surge engine│
 └───────────────────────────────┘                     └──────────────────────────┘
        │ ride.requested   ▲ ride.offered / match-failed       ▲ ride.requested (demand)
        │ offer-declined   │                                    │ driver.location (supply)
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
| **pricing-service** | Fare tariffs, per-zone demand/supply windows, surge multipliers, road routes | Serves REST quotes and routes (OSRM behind a circuit breaker, cached in Redis). Consumes `ride.requested`, `driver.location` |
| **matching-service** | Driver ranking, reservation locks, offering a ride to one driver at a time | gRPC to location. Consumes `ride.requested`, `ride.offer-declined`, `trip.ended`. Publishes `ride.offered` / `ride.match-failed` |
| **trip-service** | Trip lifecycle, OTP, ratings; trips stored in Redis | REST to pricing. Publishes `ride.requested`, `trip.ended`, `trip.rated`. Consumes match results |
| **common** | `location.proto`, event records, topic names, geohash, shared Kafka error handling | — |

Vehicle types (`BIKE`, `AUTO`, `CAB` = Mini, `SEDAN` = Prime Sedan) have separate geo indexes and separate
peak-pricing zones, because an auto shortage near MG Road says nothing about cab supply there.

| Type | Base | Per km | Per min | Minimum |
|---|---|---|---|---|
| Bike | ₹20 | ₹7 | ₹1 | ₹30 |
| Auto | ₹30 | ₹15 | ₹1.5 | ₹40 |
| Mini | ₹50 | ₹14 | ₹2 | ₹100 |
| Prime Sedan | ₹70 | ₹18 | ₹2.5 | ₹140 |

Fares are rounded to whole rupees and multiplied by the zone's peak-pricing factor (up to 3×). Tariffs live in
`pricing-service/src/main/resources/application.yml`.

**Ride OTP.** Booking generates a random 4-digit OTP that only the traveller sees. The driver's view of the trip
never contains it (`otp: null`), and `POST /trips/{id}/start` needs it: a wrong OTP gets **422**, so a ride can't
be started by the wrong vehicle or without the rider present.

## Security (Spring Security, JWT)

Every API needs a login token, and each person can only see and change what is theirs.

- **Travellers and partners sign in with their mobile number and a 6-digit code** (`POST /api/v1/auth/otp`, then
  `POST /api/v1/auth/verify`). Codes are stored only as a hash in Redis, last 5 minutes, work once, allow 5 tries,
  and at most 6 can be sent per number per hour. Codes go out by SMS through `SMS_PROVIDER` (MSG91, Fast2SMS,
  Twilio or your own webhook; see [DEPLOY.md](DEPLOY.md#4-sms-for-login-codes)). Locally there is no provider, so
  the code is shown on screen (`AUTH_DEV_OTP=true`, the default). With `SAFAR_ENV=production` (set by
  `docker-compose.prod.yml`) trip-service refuses to start with codes on screen, no SMS provider, a weak admin password or
  a known `JWT_SECRET`.
- **Admin** signs in with `ADMIN_PASSWORD` (10 wrong tries lock it for 15 minutes). `./run.sh` generates the password
  and the token-signing secret `JWT_SECRET` once into `~/.safar/secrets` (readable only by you) and prints the password.
- Tokens are HS256 JWTs signed with `JWT_SECRET`; all four services check them (OAuth2 resource server).
  Roles: `RIDER`, `DRIVER`, `ADMIN`, plus `SERVICE` for service-to-service calls and `SIMULATOR` for the demo fleet,
  which may only drive its own `sim-*` drivers.
- Rules: a traveller sees only their own rides (with the ride OTP) and is the only one who can rate them; a driver
  can only send their own location, see rides offered or assigned to them (never the OTP), and accept, start or
  end only those; ride lists of everyone, `/api/v1/drivers`, peak-pricing zones and `/actuator/*` (except health)
  are for Admin. No token gives **401**, someone else's ride **403**.
- **Privacy:** ids hold mobile numbers, so whenever one person would see another's id (rider and partner in a ride,
  cars on the map, data downloads) it is replaced by a keyed pseudonym (`p-…`). Riders follow their partner through
  `GET /api/v1/drivers/for-trip/{tripId}`, with the position only during the ride. Sign-up stores consent to the
  Terms and Privacy Policy (`/legal/`); `GET /api/v1/me/data` downloads your data, `DELETE /api/v1/me` deletes the account
  (rides anonymised, every login revoked). Rides expire after `TRIP_RETENTION_DAYS` (90).
- **Sign-out and revocation:** `POST /api/v1/auth/logout` revokes the token on every service (Redis deny list checked
  by each service's JWT validator); deleting an account revokes all of that person's tokens.
- **Audit log** of admin sign-ins, support actions and account deletions (`GET /api/v1/admin/audit`, Admin, Audit log).

## Web portals (`frontend/`)

Three separate apps built from one Vite multi-page project, sharing only the API client and map helpers in `src/shared/`.

| Portal | URL | What it does |
|---|---|---|
| **Safar, traveller app** | `/` | "Where to?" **search any address, landmark, station or area in India** (suggestions as you type, nearest first), tap the map, or drag a pin to the exact spot; every pin gets its real address. **Saved places**: save a pickup or drop as *Home* or *Work*, and recent destinations appear as one-tap chips. Every ride option (Bike, Auto, Mini, Prime Sedan) with its ₹ fare, how many minutes away the nearest driver is, and a *Peak* tag; **Fare details** breaks the fare into ride fare and peak pricing. Pay by UPI or Cash. Once assigned it shows the **OTP**, the driver's name, rating and **number plate**, and the vehicle gliding along the road towards you, pointing the way it is driving, with the map keeping the car and your pickup in view as it approaches. **Share ride** sends the driver, vehicle and route through the phone's share sheet (or copies them), and **Emergency 112** calls the emergency number. Cancelling asks for confirmation. At the end it shows what to pay, asks for a **1–5 star rating**, and offers a **receipt** to print or save as PDF (also for any past ride in *Recent rides*). Sign-in with name and +91 mobile number, agreeing to the Terms and Privacy Policy; ride history follows the number. **Privacy** (top bar): download your data or delete your account. |
| **Safar Partner, driver app** | `/driver/` | Two-step sign-up: verify the +91 mobile number, then vehicle type and registration (e.g. `KA 05 AB 4321`). **On duty / Off duty** switch in the top bar. **GPS on** uses the phone's live location (sent every 15 m moved or 4 s); with GPS off, tap the map to move, or press *Navigate (demo drive)* and the vehicle drives itself along the road route. The blue line is the road route to the pickup, then to the drop. **Live navigation**: as soon as the vehicle starts moving the map follows it **heading-up** (it turns so the direction of travel points up, with the road ahead filling the screen), zooms by speed (closer in slow traffic, further out on fast roads) and shows a **next-turn banner** ("350 m · Turn left onto MG Road", then the turn after, minutes left and arrival time). The vehicle is drawn snapped to the road and glides along it between updates. Drag the map to look around and it hands over control (*Re-centre* brings the camera back, and it re-centres by itself after 12 seconds); *Overview* shows the whole route north-up. Leave the route and it is re-planned from where you are, starting in the direction you are driving. **Navigate in Google Maps** opens Google's own turn-by-turn directions. A **ride request** vibrates the phone, plays a tone and shows fare, payment, distance to pickup and a 20-second countdown: *Accept* or *Decline*. *Reached pickup* → enter the rider's **OTP** → *Start ride* → *Reached drop* → *End ride* → **"Collect cash ₹123"** or **"Paid via UPI"**. If the rider never turns up, *Rider didn't come* cancels the ride and frees the driver. The **Earnings** tab shows today, 7 days or 30 days: total, cash collected versus UPI, a 7-day chart and every completed ride. **Privacy** (top bar): download your data or delete your partner account. |
| **Safar Admin** | `/admin/` | Sidebar with five pages. **Overview**: partners online per vehicle type, rides in progress, completed rides and gross fares in ₹, peak pricing, a **Needs attention** list (services down, open breakers, rides stuck for over 10 minutes, travellers waiting), a live **map of India** per vehicle type with a **peak-pricing heatmap**, pricing zones and a 7-day chart of rides and fares. **Rides**: search by place, partner or ride id, filter by status and vehicle, **export CSV**, and open a ride to see its details, **cancel** it (recorded as cancelled by Safar support) or end a stuck ride. **Partners**: every registered partner with mobile number, vehicle, rating, rides, earnings and last seen; **suspend** a partner (taken off duty and kept out of matching) and reinstate them. **Services**: health of all 4 services and live **circuit-breaker** state. **Audit log**: admin sign-ins (and failed attempts), support actions and account deletions, searchable. |

**Registered partners only.** The location service accepts locations only from registered partners (ids
`partner-<mobile>`, created by signing up in the partner app with a login code), and lists and matches only them.
Demo drivers left over from earlier runs are removed when it starts. To get rides, open `/driver/` (on a phone or in a
second browser window), sign up and go on duty; a traveller's request then goes to the nearest registered partner.

**Demo mode (optional): fleet simulator** (`frontend/sim/fleet.mjs`), off unless you start with `SIM=1 ./run.sh`
(or `DEMO_DRIVERS=true docker compose --profile demo up`). A small Node script that stands in for driver phones: 8 drivers
(3 autos, 2 bikes, 2 Minis, 1 sedan) in each of 10 major cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai,
Kolkata, Pune, Ahmedabad, Jaipur, Lucknow; `SIM_CITIES` to change), with local number plates (MH, DL, TS…). Set a
`POST /sim/spawn?lat=..&lon=..` brings six drivers near any other place. Every second it sends each
driver's GPS ping through the public API. Everyone drives **along real roads**: idle drivers cruise nearby, and
drivers given a ride drive to the pickup, get the OTP from the rider, start the ride, drive to the
drop and end it, each leg following the road route from `/api/v1/routes`. Time is compressed (`SPEED_KMH`, 300 by
default) so a ride takes a minute or two. `npm run dev` starts it with the web server; with Docker it is the `simulator` service in the `demo` profile. On
Ctrl-C it takes its drivers off duty. `FLEET="AUTO=3,BIKE=2,CAB=2,SEDAN=1"` sets the fleet per city.

**Anywhere in India, exact points.** Place search and pin addresses use OpenStreetMap data through a
[Photon](https://photon.komoot.io) geocoder (`GET /api/v1/places?q=…`, `/api/v1/places/reverse`), limited to India,
cached in Redis and behind a `geocoding` circuit breaker; if it can't be reached, search falls back to a built-in
list of 78 Indian cities and pins are named "Near <city>". Set `GEOCODER_URL` to use your own Photon. Every pickup
and drop keeps the exact coordinates where the pin was put, with its address, which the driver sees on the ride
request. Rides must start and end in India and be at most 150 km (straight line) apart; the API refuses others
with a clear reason. **Street map by default** (CARTO Voyager), with a satellite option: Esri World Imagery (sub-metre satellite and aerial photos of Indian cities)
with road and place-name overlays, zoomable to 21, so a pickup can be placed on the right gate or building. The
**Map / Satellite** button (bottom-left of every map) switches between the two; the choice is
remembered. To use your own imagery provider, set `VITE_SATELLITE_TILE_URL` in `frontend/.env.local` (see
`.env.example`).

**Roads and GPS.** Routes come from an [OSRM](https://project-osrm.org) routing engine through pricing-service
(`GET /api/v1/routes`): fares use the road distance and driving time (OSRM time × 1.6 for city traffic), the maps draw
the road, and a moving vehicle's line shrinks as it drives and is re-routed if it leaves the road drawn. Routes are
cached in Redis for 12 h. By default the free public OSRM demo server is used, which needs internet and is meant for
light use: for real traffic run your own (`docker run osrm/osrm-backend` with an India extract) and set
`ROUTING_URL=http://your-osrm:5000`. If routing can't be reached, routes are estimated (straight line × 1.3) and drawn
dashed, the circuit breaker (`routing`, shown in Admin) stops waiting on it, and everything keeps working.
Browsers give a page GPS only on `localhost` or `https://`: on this computer use localhost; for a phone run
`./run.sh phone` and open the `https://<your-computer's-IP>:5173/driver/` address it prints (accept the self-signed
certificate, then allow location).

**Google Maps (optional, most precise).** Put a key in `.env.local` at the top of the project (ignored by git; see
`.env.example`) and `./run.sh` uses it:
```bash
GOOGLE_MAPS_API_KEY=AIza...      # Routes API, Places API (New), Geocoding API, Map Tiles API enabled
```
Then routes and fares use Google's **traffic-aware** driving routes, "Where to?" uses **Google Places** autocomplete
(India only, the picked place's exact coordinates are fetched on selection; typing and picking count as one billed
session) **plus Google Text Search**, so every matching place Google knows (shops, offices, housing societies,
temples, streets…) shows up for pickup and drop, up to 20 per search, not just autocomplete's 5. Opening a pickup or
drop box before typing lists the **Google places around the pickup**, nearest first. Pins get Google street
addresses (Geocoding API), or, if the key has no Geocoding API, the name of the Google place on the pin ("Near
Shaniwar Wada"), and both map styles use **Google map tiles** (satellite with Google's
roads and labels, or the Google roadmap) with Google's attribution. The server key never reaches the browser; the
tiles use `GOOGLE_MAPS_BROWSER_KEY` if set (restrict it by HTTP referrer), otherwise the same key. Google content is not
stored (routes are reused for 5 minutes only). If Google refuses the key or is down, each part falls back on its own
to the open-data providers above (separate `googleRouting` / `googlePlaces` / `googleGeocoding` circuit breakers), so nothing breaks.
Google charges per request beyond its monthly free usage: set budget alerts and per-API quotas in the Cloud console.
With Docker: `GOOGLE_MAPS_API_KEY=... docker compose up --build`.

Map: Leaflet with CARTO/OpenStreetMap tiles; a plain grid shows if tiles can't load. To use your own CARTO key
(Voyager style), put `VITE_CARTO_API_KEY=...` in `frontend/.env.local` (git-ignored; see `.env.example`), or
`export CARTO_API_KEY=...` before `docker compose up --build`. Without a key the public tiles are used.
Colour rules: driver and breaker states use reserved status colours, always paired with an icon and a text label;
surge uses a single-hue sequential ramp with a legend.

## Request flow

1. `POST /api/v1/trips`: trip-service fetches a **quote** from pricing over REST, stores the trip as `REQUESTED`,
   publishes `ride.requested` (key = tripId), and returns **202**.
2. matching-service consumes the request and calls location-service over **gRPC** with an **expanding ring**
   (2 → 5 → 10 km). It ranks candidates by `distanceKm + ratingWeight × (5 − rating)`, reserves the best one
   with Redis `SET NX EX` (so no other trip is offered the same driver), and publishes `ride.offered`.
   trip-service puts the offer on the trip; the driver app shows it with a 20 s countdown.
   - **Decline**, or no answer in 20 s (trip-service checks every second): trip-service publishes
     `ride.offer-declined`; matching releases that driver, remembers they passed, and offers the trip to the
     next-best driver. After 3 drivers pass, or when nobody else is in range, the rider gets `NO_DRIVER_FOUND`.
   - **Accept**: trip-service checks the offer is still theirs and unexpired, assigns the driver and publishes
     `ride.matched`.
3. The trip is `DRIVER_ASSIGNED`. location-service marks the driver `BUSY`,
   removes them from the GEO set, and publishes a supply update. pricing-service sees supply drop.
4. `complete` / `cancel` publishes `trip.ended`. location-service makes the driver available again, and
   matching-service releases the reservation.
5. The rider rates the trip: `trip.rated` (key = driverId). location-service folds it into the driver's average
   with a Lua script, counting each trip once; matching ranks drivers by that average.

**Trip storage.** Trips are JSON in Redis (`trip:{id}`, plus sorted-set indexes per rider and per driver and a set of
active trips), so they survive restarts and every trip-service replica sees the same data. Updates are optimistic:
read, apply the state-machine change, then a Lua compare-and-set on the trip's `version` writes the trip and its
indexes together; a concurrent writer makes it retry on the fresh copy. Set `TRIPS_STORE=memory` to keep them in
process instead.

## Geo-indexing (location-service)

```
drivers:geo:{BIKE|AUTO|CAB|SEDAN}  GEO set — AVAILABLE drivers only, so searches skip busy ones
drivers:heartbeat       ZSET driverId → last ping; a scheduled job evicts drivers silent > 60s
driver:{id}             HASH status, vehicleType, lat, lon, rating, name, vehicleNumber, lastSeen, currentTrip
trip-ended:{tripId}     tombstone, so a late ride.matched for a finished trip is ignored
```
`GEOSEARCH … BYRADIUS … ASC COUNT n` over-fetches, then re-checks status and heartbeat against the hash.
So the GEO set only speeds up the search. If it briefly disagrees with the hash during a race,
it can never return a busy or stale driver.

## Peak (surge) pricing (pricing-service)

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
| Pricing down | Fallback: local ₹ tariff per vehicle type, surge 1.0, `estimated: true`. Booking keeps working |
| Location down | Matching publishes `ride.match-failed{LOCATION_SERVICE_UNAVAILABLE}`, so the rider gets an answer instead of a hung trip |
| Matching down | A sweeper fails bookings with no answer (and no pending offer) after 45 s (`MATCH_TIMEOUT`). If matching catches up later, the late offer for the finished trip hands the driver straight back |
| Driver doesn't answer | The offer expires after 20 s and goes to the next driver; their app may be closed or offline |
| Restart | Trips live in Redis (AOF on with `run.sh`), Kafka offsets are committed after processing, drivers re-register with their next ping |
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
- **Cancel vs. match race**: if the rider cancels while matching is in flight (or while the offer is pending), the late offer triggers a
  `trip.ended` that hands the driver straight back.
- **Synchronous publish** before the offset is committed (`send().get()`, `acks=all`, idempotent producer).

## Running

### Option A: one command (recommended)
```bash
./run.sh            # start everything; Ctrl-C stops it
./run.sh phone      # same, and serve on your Wi-Fi over https so phones can use real GPS
./run.sh status     # what is running
./run.sh stop       # stop anything left running
./run.sh doctor     # diagnostic report: ports, versions, errors
SIM=1 ./run.sh      # demo mode: add simulated drivers in 10 cities (normally only registered partners)
SKIP_BUILD=1 ./run.sh   # reuse the jars from the last build
```
It works on macOS (Intel and Apple Silicon) and Linux. It uses Java 21+, Maven, Node 18+ and Redis from your PATH
if you have them, and otherwise downloads them once into `~/.safar` (no sudo). Kafka always goes there. On a Mac,
Redis is compiled once from source, which needs Apple's command-line tools: if the script asks, run
`xcode-select --install` and start it again. It then starts Redis and Kafka (data kept in `~/.safar`), builds the
services, starts them (logs in `.run/logs/`), and runs the web portals.
It prints the **Admin password**; travellers and partners sign in with any Indian mobile number and the code shown
on screen. Optional settings (such as a Google Maps key) go in `.env.local`, see `.env.example`.

### Option B: Docker
```bash
docker compose up --build
open http://localhost:3000          # traveller app
open http://localhost:3000/driver/  # partner (driver) app
open http://localhost:3000/admin/   # admin console
# optional API walkthrough (uses test drivers, so start with DEMO_DRIVERS=true ... --profile demo); needs curl + jq
ADMIN_PASSWORD=safar-admin ./scripts/demo.sh
```
The Compose file has a local-only default `JWT_SECRET` and Admin password `safar-admin`: export your own
`JWT_SECRET` (48 random characters) and `ADMIN_PASSWORD` before running it anywhere but your own computer.

### Option C: by hand
With Redis on 6379 and Kafka on 9092 already running:
```bash
export JWT_SECRET=$(LC_ALL=C tr -dc A-Za-z0-9 </dev/urandom | head -c 48) ADMIN_PASSWORD=choose-one AUTH_DEV_OTP=true
mvn install
for s in location pricing matching trip; do
  java -jar $s-service/target/$s-service-1.0.0-SNAPSHOT.jar > /tmp/$s.log 2>&1 &
done
cd frontend && npm install && npm run dev:web   # web server on http://localhost:5173 (npm run dev adds the demo fleet)
```
Use two browser windows, or one normal and one private, to be the traveller and the driver at the same time.

`mvn test` runs 85 tests, including the access rules (`TripSecurityTest`), login codes (`AuthServiceTest`) and the
Google clients against a local stand-in (`GoogleMapsTest`). The Redis tests (`DriverGeoRepositoryRedisTest`, database 15, and
`RedisTripRepositoryTest`, database 14) need a Redis at `REDIS_HOST:REDIS_PORT` and are skipped if none is reachable.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Anything fails | Run `./run.sh doctor` and read (or share) the report: it lists what holds each port, service health and the errors in every log. |
| **400 Bad Request** everywhere, or old screens | Old copies of the services were still running from an earlier start. `./run.sh` now stops them and starts the new build; if you started services by hand, stop them first (`./run.sh stop`, or quit the Terminal windows). |
| "… in use by Docker" | This project's `docker compose up` is still running. Either `docker compose down` and then `./run.sh`, or use Docker only: `docker compose up --build` and open <http://localhost:3000>. |
| "Port 8080 is needed … another program is using it" | Some other app uses that port. Quit it, or `kill <pid>` as the message says. |
| "Safar is already running in another Terminal window" | Use that window, or `./run.sh stop`, then start again. |
| A download fails | Check your internet connection and run `./run.sh` again; finished downloads are kept in `~/.safar`. |
| "xcode-select --install" | Redis is compiled once on a Mac. Install Apple's command-line tools as asked, then run again. |
| Search only finds cities; pins say "Near <city>" | The place search server (Photon) can't be reached: check the internet connection, or set `GEOCODER_URL` to your own Photon. |
| Routes are straight dashed lines; "Road routing server not reachable" | The OSRM server can't be reached (no internet, or a firewall). Fares and maps fall back to estimates. Fix the connection or set `ROUTING_URL` to your own OSRM. |
| "Location needs a secure page" / GPS doesn't work on a phone | Phones only allow GPS on https: start with `./run.sh phone` and open the https address it prints, accept the certificate warning, then allow location. Phone and computer must be on the same Wi-Fi. |
| "Please sign in again" / back at the sign-in screen | The login token expired or the secrets changed (e.g. `~/.safar/secrets` was deleted). Sign in again. |
| Admin password forgotten | It is in `~/.safar/secrets` (`ADMIN_PASSWORD=`). Change it there and restart. |
| Google search/routes not used although a key is set | Check that Routes API, Places API (New) and Geocoding API are enabled for the key and billing is on; the Admin page shows the `googleRouting`/`googlePlaces` breakers. Until fixed, the open-data providers are used. |
| App shows "… service is not running" | That service crashed: its log is in `.run/logs/`. Restart with `./run.sh`. |

### API sketch

Every call except login needs `Authorization: Bearer <token>`.
```bash
# Login (trip-service)
POST :8080/api/v1/auth/otp     {"phone":"9845012345","role":"RIDER"}     # or "DRIVER"; demo mode returns devOtp
POST :8080/api/v1/auth/verify  {"phone":"9845012345","role":"RIDER","otp":"123456","name":"Priya","acceptTerms":true}  # -> {token,...}
POST :8080/api/v1/auth/admin   {"password":"..."}
POST :8080/api/v1/auth/logout                       # revokes this token everywhere
GET  :8080/api/v1/legal                             # operator and grievance contact (public)
GET  :8080/api/v1/me/data                           # traveller/partner: download my data (JSON)
DELETE :8080/api/v1/me                              # delete my account (partners first DELETE :8081/api/v1/drivers/{id})
GET  :8080/api/v1/admin/audit?limit=200             # admin: audit log

# Partner (driver) app
PUT  :8081/api/v1/drivers/{id}/location   {"latitude":12.976,"longitude":77.607,"vehicleType":"AUTO","rating":4.8,
                                           "name":"Ramesh Kumar","vehicleNumber":"KA 01 AB 1234"}
PUT  :8081/api/v1/drivers/{id}/status     {"status":"OFFLINE"}
GET  :8081/api/v1/drivers                 GET :8081/api/v1/drivers/{id}   # admin / the partner themself
GET  :8081/api/v1/drivers/for-trip/{tripId}   # rider: their partner (pseudonym; position only during the ride)
DELETE :8081/api/v1/drivers/{id}          # partner deletes their profile (409 during a ride)
PUT|DELETE :8081/api/v1/drivers/{id}/suspension   # admin: suspend / reinstate a partner
GET  :8081/api/v1/drivers/suspended       # admin: suspended partner ids
GET  :8081/api/v1/drivers/nearby?lat=..&lon=..&radiusKm=3&vehicleType=AUTO
grpcurl -plaintext -d '{"latitude":12.975,"longitude":77.606,"radius_km":3,"limit":5,"vehicle_type":"AUTO"}' \
        localhost:9090 rideshare.location.v1.LocationService/FindNearbyDrivers

# Pricing
GET  :8082/api/v1/pricing/quote?pickupLat=..&pickupLon=..&dropoffLat=..&dropoffLon=..&vehicleType=AUTO
GET  :8082/api/v1/pricing/surge?lat=..&lon=..&vehicleType=AUTO
GET  :8082/api/v1/pricing/zones           # active zones: demand, supply, multiplier
GET  :8082/api/v1/places?q=pune+junction&lat=..&lon=..   # address search in India, nearest first
GET  :8082/api/v1/places/details?id=google:..&session=..   # coordinates of a Google suggestion
GET  :8082/api/v1/places/nearby?lat=..&lon=..              # Google places around a point, nearest first
GET  :8082/api/v1/places/reverse?lat=..&lon=..        # address at an exact point
GET  :8082/api/v1/places/cities                       # major Indian cities
GET  :8082/api/v1/routes?fromLat=..&fromLon=..&toLat=..&toLon=..[&heading=0-360]
     # road route: km, minutes, [[lat,lon]...], source road|estimate, and turn-by-turn steps
     # (lat, lon, maneuver such as turn-left or roundabout-right, instruction, road, metres).
     # heading = the way the vehicle faces, so a re-route doesn't start with a U-turn.

# Traveller app
POST :8080/api/v1/trips  {"vehicleType":"AUTO","paymentMethod":"UPI",     # rider from the token
                          "pickup":{"lat":..,"lon":..,"label":"MG Road"},"dropoff":{"lat":..,"lon":..}}
GET  :8080/api/v1/trips/{id}             # includes the OTP (traveller's view)
GET  :8080/api/v1/trips?riderId=..&driverId=..&active=true   # with driverId the OTP is hidden
POST :8080/api/v1/trips/{id}/start       {"otp":"4722"}      # 422 on a wrong OTP
GET  :8080/api/v1/trips?offeredTo=d1                         # ride requests waiting for driver d1
POST :8080/api/v1/trips/{id}/accept      {"driverId":"d1"}   # 409 if the offer expired or went to someone else
POST :8080/api/v1/trips/{id}/decline     {"driverId":"d1"}
POST :8080/api/v1/trips/{id}/complete
POST :8080/api/v1/trips/{id}/cancel                          # rider cancels before the ride starts
POST :8080/api/v1/trips/{id}/cancel      {"driverId":"d1"}   # assigned driver reports a rider no-show
# (an admin calling cancel records SUPPORT_CANCELLED)
POST :8080/api/v1/trips/{id}/rating      {"stars":5}         # once, after COMPLETED

# Admin
GET  :8080/actuator/circuitbreakers     GET :8083/actuator/circuitbreakerevents
```

## What a production version would add

Hosting it today is covered by [DEPLOY.md](DEPLOY.md): HTTPS, SMS login, persistence, backups, rate limits, health checks and CI.
Beyond that, see [DEPLOY.md § Before you announce it](DEPLOY.md#7-before-you-announce-it) for launch items (online payments,
partner document checks, legal review), and for larger scale:

- **A relational store + transactional outbox** for trips (Postgres + Debezium) instead of Redis and the publish-after-save step.
- Refresh tokens, and
  asymmetric (RS256) token signing from a dedicated auth service so services hold only the public key.
- **Batch matching** over many requests at once (Hungarian / min-cost flow) instead of one offer at a time.
- **Push updates** (WebSocket/SSE) instead of the web app polling every 1–2 s.
- An **API gateway / BFF** with auth in front of the services; the web app currently reaches them through a path-routing proxy.
- **Redis Cluster**: hash-tag keys so the multi-key Lua scripts stay in one slot; shard geo indexes by city.
- **Surge engine sharding** or leader election, since every replica recomputes every zone now (safe, but redundant).
- A self-hosted OSRM/Valhalla with live traffic for ETAs, map matching of noisy GPS, OpenTelemetry tracing across REST/gRPC/Kafka, schema registry (Avro/Protobuf) for events.
