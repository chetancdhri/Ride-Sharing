package com.rideshare.pricing.config;

import com.rideshare.proto.location.VehicleType;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;

@ConfigurationProperties(prefix = "pricing")
public record PricingProperties(
        String currency,
        Duration quoteTtl,
        double roadFactor,
        Map<VehicleType, Rate> rates,
        Surge surge) {

    /** Per-vehicle tariff. */
    public record Rate(BigDecimal baseFare, BigDecimal perKm, BigDecimal perMinute, BigDecimal minimumFare,
                       double avgSpeedKmh) {
    }

    /**
     * @param zonePrecision     geohash length that defines a surge zone
     * @param demandWindow      ride requests counted over this sliding window
     * @param supplyWindow      a driver counts as supply if it pinged within this window
     * @param minDemand         no surge below this many requests (avoids surging on noise)
     * @param sensitivity       multiplier growth per unit of demand/supply ratio above 1
     * @param maxMultiplier     regulatory / product cap
     * @param smoothing         EMA weight of the newest raw value, 0..1 (lower = steadier prices)
     */
    public record Surge(int zonePrecision, Duration demandWindow, Duration supplyWindow, int minDemand,
                        double sensitivity, double maxMultiplier, double smoothing) {
    }
}
