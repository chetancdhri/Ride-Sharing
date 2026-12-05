package com.rideshare.trip.client;

import com.rideshare.common.geo.GeoUtils;
import com.rideshare.proto.location.VehicleType;
import com.rideshare.trip.domain.FareQuote;
import com.rideshare.trip.domain.GeoPoint;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * Last-resort pricing used while pricing-service is down: a flat per-km tariff with no surge.
 * Product trade-off: during an outage we would rather keep taking rides at a slightly
 * wrong price (flagged as estimated) than reject every request.
 */
@Component
public class FallbackFareEstimator {

    private record Tariff(double base, double perKm, double minimum, double speedKmh) {
    }

    private static Tariff tariff(VehicleType type) {
        return switch (type) {
            case BIKE -> new Tariff(20, 8, 30, 24);
            case CAB -> new Tariff(50, 16, 100, 22);
            case SEDAN -> new Tariff(70, 20, 140, 22);
            default -> new Tariff(30, 16, 40, 20); // AUTO
        };
    }

    public FareQuote estimate(VehicleType type, GeoPoint pickup, GeoPoint dropoff) {
        double km = GeoUtils.haversineKm(pickup.lat(), pickup.lon(), dropoff.lat(), dropoff.lon()) * 1.3;
        Tariff t = tariff(type);
        int minutes = (int) Math.max(1, Math.ceil(km / t.speedKmh() * 60));
        BigDecimal fare = BigDecimal.valueOf(Math.max(t.minimum(), t.base() + t.perKm() * km))
                .setScale(0, RoundingMode.HALF_UP);
        return new FareQuote(fare, "INR", 1.0, Math.round(km * 100) / 100.0, minutes, true);
    }
}
