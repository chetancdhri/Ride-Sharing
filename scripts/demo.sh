#!/usr/bin/env bash
# End-to-end walkthrough of the Safar ride-hailing backend in Bengaluru (fares in ₹).
# Run it against a running stack (docker compose up, or the services run locally). Requires: curl, jq.
# Its test drivers (auto-1, bike-1, ...) are demo drivers, so the stack must run in demo mode:
#   SIM=1 ./run.sh      or      DEMO_DRIVERS=true docker compose --profile demo up
# Normally only registered partners can drive. If the fleet simulator runs too, its drivers compete for these rides.
#
# Every API needs a login. The script signs in as the operator (ADMIN_PASSWORD, or the one ./run.sh saved in
# ~/.safar/secrets) to drive the test drivers and book the rush-hour rides, and as a traveller with a
# mobile number + login code (the stack must run with AUTH_DEV_OTP=true, the default, so the code is returned).
set -euo pipefail

TRIP=${TRIP_URL:-http://localhost:8080}
LOC=${LOCATION_URL:-http://localhost:8081}
PRICE=${PRICING_URL:-http://localhost:8082}
MATCH=${MATCHING_URL:-http://localhost:8083}

PLAT=12.9755; PLON=77.6068   # pickup: MG Road Metro Station
DLAT=12.9352; DLON=77.6245   # drop:   Koramangala 5th Block

# N random characters from a set. Its own subshell without pipefail: head closing the pipe early is normal,
# but tr then gets SIGPIPE, which would otherwise abort the script (exit code 141).
rand_chars() { (set +o pipefail; LC_ALL=C tr -dc "$1" </dev/urandom | head -c "$2"); }

SECRETS="${SAFAR_HOME:-$HOME/.safar}/secrets"
if [ -z "${ADMIN_PASSWORD:-}" ] && [ -f "$SECRETS" ]; then ADMIN_PASSWORD="$(sed -n 's/^ADMIN_PASSWORD=//p' "$SECRETS")"; fi
: "${ADMIN_PASSWORD:?set ADMIN_PASSWORD (docker compose default: safar-admin)}"
json() { curl -sf -H 'Content-Type: application/json' "$@"; }
ADMIN="Authorization: Bearer $(json -d "{\"password\":\"$ADMIN_PASSWORD\"}" "$TRIP/api/v1/auth/admin" | jq -r .token)"
rider_login() { # phone -> bearer header
  local code; code=$(json -d "{\"phone\":\"$1\",\"role\":\"RIDER\"}" "$TRIP/api/v1/auth/otp" | jq -r .devOtp)
  echo "Authorization: Bearer $(json -d "{\"phone\":\"$1\",\"role\":\"RIDER\",\"otp\":\"$code\",\"name\":\"Demo Rider\",\"acceptTerms\":true}" "$TRIP/api/v1/auth/verify" | jq -r .token)"
}
# A fresh number each run (login codes are rate-limited per number).
PHONE="9$(rand_chars '0-9' 9)"
RIDER=$(rider_login "$PHONE")
A() { curl -H "$ADMIN" "$@"; }
R() { curl -H "$RIDER" "$@"; }

step() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
ping_driver() { # id lat lon type rating name plate
  A -sf -X PUT "$LOC/api/v1/drivers/$1/location" -H 'Content-Type: application/json' \
    -d "{\"latitude\":$2,\"longitude\":$3,\"vehicleType\":\"$4\",\"rating\":$5,\"name\":\"$6\",\"vehicleNumber\":\"$7\"}" > /dev/null
}
book() { # riderId vehicleType paymentMethod (as the operator: an admin may book for anyone)
  A -sf -X POST "$TRIP/api/v1/trips" -H 'Content-Type: application/json' -d "{
    \"riderId\":\"$1\",\"vehicleType\":\"$2\",\"paymentMethod\":\"$3\",
    \"pickup\":{\"lat\":$PLAT,\"lon\":$PLON,\"label\":\"MG Road Metro Station\"},
    \"dropoff\":{\"lat\":$DLAT,\"lon\":$DLON,\"label\":\"Koramangala 5th Block\"}}"
}
wait_settled() { # tripId [R|A] -> prints the trip once a driver took it (or matching gave up)
  # Each ride is offered to one driver at a time. The script's own drivers accept at once (as the operator);
  # simulator drivers accept on their own.
  for _ in $(seq 1 100); do
    t=$(${2:-A} -sf "$TRIP/api/v1/trips/$1")
    [ "$(jq -r .status <<<"$t")" != "REQUESTED" ] && { echo "$t"; return; }
    offered=$(A -sf "$TRIP/api/v1/trips/$1" | jq -r '.offer.driverId // empty')
    if [ -n "$offered" ] && [ "${offered#sim-}" = "$offered" ]; then
      A -s -o /dev/null -X POST "$TRIP/api/v1/trips/$1/accept" -H 'Content-Type: application/json' -d "{\"driverId\":\"$offered\"}"
    fi
    sleep 0.2
  done
  echo "$t"
}

if [ "$(A -s -o /dev/null -w '%{http_code}' -X PUT "$LOC/api/v1/drivers/auto-1/location" -H 'Content-Type: application/json' \
      -d "{\"latitude\":12.9765,\"longitude\":77.6075,\"vehicleType\":\"AUTO\"}")" = 403 ]; then
  echo "This walkthrough uses test drivers, which need demo mode: start with  SIM=1 ./run.sh" >&2; exit 1
fi

step "Drivers go on duty (GPS pings -> Redis GEO + driver.location events)"
ping_driver auto-1 12.9765 77.6075 AUTO 4.2 "Ramesh Kumar"   "KA 01 AB 1234"   # ~150 m away, low rating
ping_driver auto-2 12.9795 77.6105 AUTO 4.9 "Imran Pasha"    "KA 03 CD 5678"   # ~600 m away, high rating
ping_driver auto-3 12.9950 77.6300 AUTO 4.8 "Suresh Gowda"   "KA 05 EF 9012"   # ~3.3 km, only in the 5 km ring
ping_driver bike-1 12.9745 77.6055 BIKE 4.7 "Kiran Naik"     "KA 51 GH 3456"
A -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=AUTO" \
  | jq -r '.[] | "  \(.driverId)  \(.distanceKm*1000|round) m  ★ \(.rating)"'

step "Fare quotes in ₹ for every vehicle type (REST -> pricing)"
for v in BIKE AUTO CAB SEDAN; do
  A -sf "$PRICE/api/v1/pricing/quote?pickupLat=$PLAT&pickupLon=$PLON&dropoffLat=$DLAT&dropoffLon=$DLON&vehicleType=$v" \
    | jq -r --arg v "$v" '"  \($v)\t₹\(.totalFare)  (\(.distanceKm) km, peak \(.surgeMultiplier)x)"'
done

step "Traveller signs in with +91 $PHONE and books an Auto, pays cash (202, async matching over Kafka + gRPC)"
ride=$(R -sf -X POST "$TRIP/api/v1/trips" -H 'Content-Type: application/json' -d "{
    \"vehicleType\":\"AUTO\",\"paymentMethod\":\"CASH\",
    \"pickup\":{\"lat\":$PLAT,\"lon\":$PLON,\"label\":\"MG Road Metro Station\"},
    \"dropoff\":{\"lat\":$DLAT,\"lon\":$DLON,\"label\":\"Koramangala 5th Block\"}}")
jq -c '{id, status, fare: .fare.totalFare, currency: .fare.currency, otp}' <<<"$ride"
ride=$(wait_settled "$(jq -r .id <<<"$ride")" R)
jq -c '{status, driverId, pickupEtaMinutes, otp}' <<<"$ride"
echo "  (the traveller sees their partner by pseudonym, never by the id that holds their mobile number)"
rid=$(jq -r .id <<<"$ride"); otp=$(jq -r .otp <<<"$ride")
driver=$(A -sf "$TRIP/api/v1/trips/$rid" | jq -r .driverId)
echo "  operations see the partner: $driver (auto-2 should beat the closer auto-1: rating-weighted cost 0.6+0.1 < 0.15+0.8)"

step "Assigned driver is BUSY and gone from the geo index"
sleep 1
A -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=AUTO" | jq -c '[.[].driverId]'

step "Driver's view of the trip hides the OTP"
A -sf "$TRIP/api/v1/trips?driverId=$driver&active=true" | jq -c '.[0] | {status, otp}'

step "Wrong OTP is refused (422), the rider's OTP starts the ride"
A -s -o /dev/null -w "  start with OTP 0000 -> HTTP %{http_code}\n" -X POST "$TRIP/api/v1/trips/$rid/start" \
  -H 'Content-Type: application/json' -d '{"otp":"0000"}'
A -sf -X POST "$TRIP/api/v1/trips/$rid/start" -H 'Content-Type: application/json' -d "{\"otp\":\"$otp\"}" | jq -c '{status}'

step "Ride ends -> trip.ended frees the driver"
A -sf -X POST "$TRIP/api/v1/trips/$rid/complete" | jq -c '{status, fare: .fare.totalFare, paymentMethod}'
sleep 1
A -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=AUTO" | jq -c '[.[].driverId]'

step "Traveller rates the driver 5 stars -> trip.rated -> location-service updates the average"
R -sf -X POST "$TRIP/api/v1/trips/$rid/rating" -H 'Content-Type: application/json' -d '{"stars":5}' | jq -c '{status, rating}'
sleep 1
A -sf "$LOC/api/v1/drivers/$driver" | jq -c '{driverId, rating}'

step "Illegal transition is rejected (409)"
A -s -o /dev/null -w "  complete an already-completed trip -> HTTP %{http_code}\n" -X POST "$TRIP/api/v1/trips/$rid/complete"

step "A bike taxi paid by UPI"
bike=$(wait_settled "$(book rider-2 BIKE UPI | jq -r .id)")
jq -c '{vehicleType, paymentMethod, status, driverId, fare: .fare.totalFare}' <<<"$bike"

step "Office rush: 10 Auto bookings at MG Road with 3 autos"
ids=()
for i in $(seq 1 10); do ids+=("$(book "rider-rush-$i" AUTO UPI | jq -r .id)"); done
for id in "${ids[@]}"; do wait_settled "$id" | jq -r '"  \(.id[0:8])  \(.status)  \(.driverId // .failureReason)"'; done

step "Peak pricing reacts (recomputed on a schedule, smoothed)"
for _ in $(seq 1 30); do
  s=$(A -sf "$PRICE/api/v1/pricing/surge?lat=$PLAT&lon=$PLON&vehicleType=AUTO")
  echo "  $(jq -c . <<<"$s")"
  [ "$(jq '.surgeMultiplier >= 2.0' <<<"$s")" = "true" ] && break
  sleep 2
done
A -sf "$PRICE/api/v1/pricing/quote?pickupLat=$PLAT&pickupLon=$PLON&dropoffLat=$DLAT&dropoffLon=$DLON&vehicleType=AUTO" \
  | jq -r '"  Auto now ₹\(.totalFare) at \(.surgeMultiplier)x peak (base ₹\(.baseFare))"'

step "Security: no login -> 401, someone else's ride -> 403"
curl -s -o /dev/null -w "  ride without a login -> HTTP %{http_code}\n" "$TRIP/api/v1/trips/$rid"
OTHER=$(rider_login "9$(rand_chars '0-9' 9)")
curl -s -o /dev/null -w "  another traveller's ride -> HTTP %{http_code}\n" -H "$OTHER" "$TRIP/api/v1/trips/$rid"

step "Circuit breaker state"
A -sf "$TRIP/actuator/circuitbreakers" | jq -c '.circuitBreakers | to_entries[] | {name: .key, state: .value.state}'
A -sf "$MATCH/actuator/circuitbreakers" | jq -c '.circuitBreakers | to_entries[] | {name: .key, state: .value.state}'
