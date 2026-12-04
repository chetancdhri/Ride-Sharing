#!/usr/bin/env bash
# End-to-end walkthrough against a running stack (docker compose up, or the services run locally).
# Requires: curl, jq.
set -euo pipefail

TRIP=${TRIP_URL:-http://localhost:8080}
LOC=${LOCATION_URL:-http://localhost:8081}
PRICE=${PRICING_URL:-http://localhost:8082}
MATCH=${MATCHING_URL:-http://localhost:8083}

# Around MG Road, Bangalore
PLAT=12.9750; PLON=77.6060   # pickup / restaurant
DLAT=12.9352; DLON=77.6245   # dropoff (Koramangala)

step() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
ping_driver() { # id lat lon type rating
  curl -sf -X PUT "$LOC/api/v1/drivers/$1/location" -H 'Content-Type: application/json' \
    -d "{\"latitude\":$2,\"longitude\":$3,\"vehicleType\":\"$4\",\"rating\":$5}" > /dev/null
}
request_trip() { # riderId type vehicleType
  curl -sf -X POST "$TRIP/api/v1/trips" -H 'Content-Type: application/json' -d "{
    \"riderId\":\"$1\",\"type\":\"$2\",\"vehicleType\":\"$3\",
    \"pickup\":{\"lat\":$PLAT,\"lon\":$PLON},\"dropoff\":{\"lat\":$DLAT,\"lon\":$DLON}}"
}
wait_settled() { # tripId -> prints final trip JSON once matching has answered
  for _ in $(seq 1 50); do
    t=$(curl -sf "$TRIP/api/v1/trips/$1")
    [ "$(jq -r .status <<<"$t")" != "REQUESTED" ] && { echo "$t"; return; }
    sleep 0.2
  done
  echo "$t"
}

step "Drivers come online (location pings -> Redis GEO + driver.location events)"
ping_driver car-1  12.9760 77.6070 CAR  4.2   # ~150 m away, low rating
ping_driver car-2  12.9790 77.6100 CAR  4.9   # ~600 m away, high rating
ping_driver car-3  12.9950 77.6300 CAR  4.8   # ~3.4 km away, only found by the 5 km ring
ping_driver bike-1 12.9740 77.6050 BIKE 4.7   # food-delivery courier
curl -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=CAR" \
  | jq -r '.[] | "  \(.driverId)  \(.distanceKm*1000|round) m  rating \(.rating)"'

step "Fare quote (REST: trip -> pricing)"
curl -sf "$PRICE/api/v1/pricing/quote?pickupLat=$PLAT&pickupLon=$PLON&dropoffLat=$DLAT&dropoffLon=$DLON&vehicleType=CAR" \
  | jq -c '{zone, surgeMultiplier, distanceKm, durationMinutes, totalFare, currency}'

step "Rider requests a RIDE (202, async matching over Kafka + gRPC)"
ride=$(request_trip rider-1 RIDE CAR)
jq -c '{id, status, fare: .fare.totalFare, surge: .fare.surgeMultiplier, estimated: .fare.estimated}' <<<"$ride"
ride=$(wait_settled "$(jq -r .id <<<"$ride")")
jq -c '{status, driverId, pickupEtaMinutes}' <<<"$ride"
echo "  (car-2 wins over the closer car-1: rating-weighted cost 0.6+0.1 < 0.15+0.8)"

step "Assigned driver is now BUSY and gone from the geo index"
sleep 1
curl -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=CAR" | jq -c '[.[].driverId]'

step "Customer places a food DELIVERY order (defaults to a BIKE courier)"
order=$(request_trip customer-7 DELIVERY BIKE)
order=$(wait_settled "$(jq -r .id <<<"$order")")
jq -c '{type, vehicleType, status, driverId, fare: .fare.totalFare}' <<<"$order"

step "Ride starts and completes -> trip.ended frees the driver"
rid=$(jq -r .id <<<"$ride")
curl -sf -X POST "$TRIP/api/v1/trips/$rid/start" | jq -c '{status}'
curl -sf -X POST "$TRIP/api/v1/trips/$rid/complete" | jq -c '{status}'
sleep 1
curl -sf "$LOC/api/v1/drivers/nearby?lat=$PLAT&lon=$PLON&radiusKm=5&vehicleType=CAR" | jq -c '[.[].driverId]'

step "Illegal transition is rejected (409)"
curl -s -o /dev/null -w "  complete an already-completed trip -> HTTP %{http_code}\n" -X POST "$TRIP/api/v1/trips/$rid/complete"

step "Demand spike: 10 ride requests in one zone with 3 cars"
ids=()
for i in $(seq 1 10); do ids+=("$(request_trip "rider-spike-$i" RIDE CAR | jq -r .id)"); done
for id in "${ids[@]}"; do wait_settled "$id" | jq -r '"  \(.id[0:8])  \(.status)  \(.driverId // .failureReason)"'; done

step "Surge engine reacts (recomputed on a schedule, smoothed)"
for _ in $(seq 1 30); do
  s=$(curl -sf "$PRICE/api/v1/pricing/surge?lat=$PLAT&lon=$PLON&vehicleType=CAR")
  echo "  $(jq -c . <<<"$s")"
  [ "$(jq '.surgeMultiplier >= 2.0' <<<"$s")" = "true" ] && break
  sleep 2
done
curl -sf "$PRICE/api/v1/pricing/quote?pickupLat=$PLAT&pickupLon=$PLON&dropoffLat=$DLAT&dropoffLon=$DLON&vehicleType=CAR" \
  | jq -c '{surgeMultiplier, baseFare, totalFare}'

step "Circuit breaker state"
curl -sf "$TRIP/actuator/circuitbreakers" | jq -c '.circuitBreakers | to_entries[] | {name: .key, state: .value.state}'
curl -sf "$MATCH/actuator/circuitbreakers" | jq -c '.circuitBreakers | to_entries[] | {name: .key, state: .value.state}'
