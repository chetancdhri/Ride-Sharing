package com.rideshare.trip.client;

import com.rideshare.common.geo.GeoUtils;
import com.rideshare.trip.domain.FareQuote;
import com.rideshare.trip.domain.GeoPoint;
import com.rideshare.proto.location.VehicleType;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * Last-resort pricing used while pricing-service is down: a conservative flat tariff with no surge.
 * Product trade-off: during an outage we would rather keep taking rides at a slightly
 * wrong price (flagged as estimated) than reject every request.
 */
@Component
public class FallbackFareEstimator {

    public FareQuote estimate(VehicleType type, GeoPoint pickup, GeoPoint dropoff) {
        double km = GeoUtils.haversineKm(pickup.lat(), pickup.lon(), dropoff.lat(), dropoff.lon()) * 1.3;
        boolean bike = type == VehicleType.BIKE;
        double perKm = bike ? 0.70 : 1.40;
        double base = bike ? 2.00 : 3.00;
        double minimum = bike ? 3.00 : 6.00;
        int minutes = (int) Math.max(1, Math.ceil(km / (bike ? 20 : 28) * 60));
        BigDecimal fare = BigDecimal.valueOf(Math.max(minimum, base + perKm * km)).setScale(2, RoundingMode.HALF_UP);
        return new FareQuote(fare, "USD", 1.0, Math.round(km * 100) / 100.0, minutes, true);
    }
}
