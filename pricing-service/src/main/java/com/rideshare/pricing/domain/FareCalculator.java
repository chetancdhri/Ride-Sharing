package com.rideshare.pricing.domain;

import com.rideshare.common.geo.GeoUtils;
import com.rideshare.pricing.config.PricingProperties;
import com.rideshare.proto.location.VehicleType;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * fare = max(minimum, base + perKm * km + perMinute * minutes) * surge. Money stays in BigDecimal and is
 * rounded to whole currency units (rupees), as Indian ride apps quote it.
 */
public final class FareCalculator {

    private final PricingProperties props;

    public FareCalculator(PricingProperties props) {
        this.props = props;
    }

    public record Fare(double distanceKm, int durationMinutes, BigDecimal baseFare, BigDecimal totalFare) {
    }

    public Fare calculate(VehicleType type, double fromLat, double fromLon, double toLat, double toLon,
                          double surgeMultiplier) {
        PricingProperties.Rate rate = props.rates().get(type);
        if (rate == null) {
            throw new IllegalArgumentException("No tariff for vehicle type " + type);
        }
        // Straight-line distance times a road factor: a cheap stand-in for a routing engine (OSRM etc.).
        double km = GeoUtils.haversineKm(fromLat, fromLon, toLat, toLon) * props.roadFactor();
        int minutes = (int) Math.max(1, Math.ceil(km / rate.avgSpeedKmh() * 60));
        BigDecimal base = rate.baseFare()
                .add(rate.perKm().multiply(BigDecimal.valueOf(km)))
                .add(rate.perMinute().multiply(BigDecimal.valueOf(minutes)))
                .max(rate.minimumFare());
        BigDecimal total = base.multiply(BigDecimal.valueOf(surgeMultiplier));
        return new Fare(Math.round(km * 100) / 100.0, minutes,
                base.setScale(0, RoundingMode.HALF_UP), total.setScale(0, RoundingMode.HALF_UP));
    }
}
