#!/usr/bin/env bash
# End-to-end walkthrough of the Safar ride-hailing backend in Bengaluru (fares in ₹).
# Run it against a running stack (docker compose up, or the services run locally). Requires: curl, jq.
# If the fleet simulator is running, its drivers compete for these rides too, so the winners may differ.
set -euo pipefail

TRIP=${TRIP_URL:-http://localhost:8080}
LOC=${LOCATION_URL:-http://localhost:8081}
PRICE=${PRICING_URL:-http://localhost:8082}
MATCH=${MATCHING_URL:-http://localhost:8083}

PLAT=12.9755; PLON=77.6068   # pickup: MG Road Metro Station
DLAT=12.9352; DLON=77.6245   # drop:   Koramangala 5th Block

step() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
ping_driver() { # id lat lon type rating name plate
  curl -sf -X PUT "$LOC/api/v1/drivers/$1/location" -H 'Content-Type: application/json' \
    -d "{\"latitude\":$2,\"longitude\":$3,\"vehicleType\":\"$4\",\"rating\":$5,\"name\":\"$6\",\"vehicleNumber\":\"$7\"}" > /dev/null
}
book() { # riderId vehicleType paymentMethod
  curl -sf -X POST "$TRIP/api/v1/trips" -H 'Content-Type: application/json' -d "{
    \"riderId\":\"$1\",\"vehicleType\":\"$2\",\"paymentMethod\":\"$3\",
    \"pickup\":{\"lat\":$PLAT,\"lon\":$PLON,\"label\":\"MG Road Metro Station\"},
    \"dropoff\":{\"lat\":$DLAT,\"lon\":$DLON,\"label\":\"Koramangala 5th Block\"}}"
}
wait_settled() { # tripId -> prints the trip once matching has answered
  for _ in $(seq 1 50); do
    t=$(curl -sf "$TRIP/api/v1/trips/$1")
    [ "$(jq -r .status <<<"$t")" != "REQUESTED" ] && { echo "$t"; return; }
    sleep 0.2
  done
  echo "$t"
}

step "Drivers go on duty (GPS pings -> Redis GEO + driver.location events)"
ping_driver auto-1 12.9765 77.6075 AUTO 4.2 "Ramesh Kumar"   "KA 01 AB 1234"   # ~150 m away, low rating
ping_driver auto-2 12.9795 77.6105 AUTO 4.9 "Imran Pasha"    "KA 03 CD 5678"   # ~600 m away, high rating
ping_driver auto-3 12.9950 77.6300 AUTO 4.8 "Suresh Gowda"   "KA 05 EF 9012"   # ~3.3 km, only in the 5 km ring
ping_driver bike-1 12.9745 77.6055 BIKE 4.7 "Kiran Naik"     "KA 51 GH 3456"
curl -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=AUTO" \
  | jq -r '.[] | "  \(.driverId)  \(.distanceKm*1000|round) m  ★ \(.rating)"'

step "Fare quotes in ₹ for every vehicle type (REST -> pricing)"
for v in BIKE AUTO CAB SEDAN; do
  curl -sf "$PRICE/api/v1/pricing/quote?pickupLat=$PLAT&pickupLon=$PLON&dropoffLat=$DLAT&dropoffLon=$DLON&vehicleType=$v" \
    | jq -r --arg v "$v" '"  \($v)\t₹\(.totalFare)  (\(.distanceKm) km, peak \(.surgeMultiplier)x)"'
done

step "Traveller books an Auto, pays cash (202, async matching over Kafka + gRPC)"
ride=$(book rider-1 AUTO CASH)
jq -c '{id, status, fare: .fare.totalFare, currency: .fare.currency, otp}' <<<"$ride"
ride=$(wait_settled "$(jq -r .id <<<"$ride")")
jq -c '{status, driverId, pickupEtaMinutes, otp}' <<<"$ride"
echo "  (auto-2 should beat the closer auto-1: rating-weighted cost 0.6+0.1 < 0.15+0.8)"
rid=$(jq -r .id <<<"$ride"); otp=$(jq -r .otp <<<"$ride")

step "Assigned driver is BUSY and gone from the geo index"
sleep 1
curl -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=AUTO" | jq -c '[.[].driverId]'

step "Driver's view of the trip hides the OTP"
curl -sf "$TRIP/api/v1/trips?driverId=$(jq -r .driverId <<<"$ride")&active=true" | jq -c '.[0] | {status, otp}'

step "Wrong OTP is refused (422), the rider's OTP starts the ride"
curl -s -o /dev/null -w "  start with OTP 0000 -> HTTP %{http_code}\n" -X POST "$TRIP/api/v1/trips/$rid/start" \
  -H 'Content-Type: application/json' -d '{"otp":"0000"}'
curl -sf -X POST "$TRIP/api/v1/trips/$rid/start" -H 'Content-Type: application/json' -d "{\"otp\":\"$otp\"}" | jq -c '{status}'

step "Ride ends -> trip.ended frees the driver"
curl -sf -X POST "$TRIP/api/v1/trips/$rid/complete" | jq -c '{status, fare: .fare.totalFare, paymentMethod}'
sleep 1
curl -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=AUTO" | jq -c '[.[].driverId]'

step "Traveller rates the driver 5 stars -> trip.rated -> location-service updates the average"
curl -sf -X POST "$TRIP/api/v1/trips/$rid/rating" -H 'Content-Type: application/json' -d '{"stars":5}' | jq -c '{status, rating}'
sleep 1
curl -sf "$LOC/api/v1/drivers/$(jq -r .driverId <<<"$ride")" | jq -c '{driverId, rating}'

step "Illegal transition is rejected (409)"
curl -s -o /dev/null -w "  complete an already-completed trip -> HTTP %{http_code}\n" -X POST "$TRIP/api/v1/trips/$rid/complete"

step "A bike taxi paid by UPI"
bike=$(wait_settled "$(book rider-2 BIKE UPI | jq -r .id)")
jq -c '{vehicleType, paymentMethod, status, driverId, fare: .fare.totalFare}' <<<"$bike"

step "Office rush: 10 Auto bookings at MG Road with 3 autos"
ids=()
for i in $(seq 1 10); do ids+=("$(book "rider-rush-$i" AUTO UPI | jq -r .id)"); done
for id in "${ids[@]}"; do wait_settled "$id" | jq -r '"  \(.id[0:8])  \(.status)  \(.driverId // .failureReason)"'; done

step "Peak pricing reacts (recomputed on a schedule, smoothed)"
for _ in $(seq 1 30); do
  s=$(curl -sf "$PRICE/api/v1/pricing/surge?lat=$PLAT&lon=$PLON&vehicleType=AUTO")
  echo "  $(jq -c . <<<"$s")"
  [ "$(jq '.surgeMultiplier >= 2.0' <<<"$s")" = "true" ] && break
  sleep 2
done
curl -sf "$PRICE/api/v1/pricing/quote?pickupLat=$PLAT&pickupLon=$PLON&dropoffLat=$DLAT&dropoffLon=$DLON&vehicleType=AUTO" \
  | jq -r '"  Auto now ₹\(.totalFare) at \(.surgeMultiplier)x peak (base ₹\(.baseFare))"'

step "Circuit breaker state"
curl -sf "$TRIP/actuator/circuitbreakers" | jq -c '.circuitBreakers | to_entries[] | {name: .key, state: .value.state}'
curl -sf "$MATCH/actuator/circuitbreakers" | jq -c '.circuitBreakers | to_entries[] | {name: .key, state: .value.state}'
