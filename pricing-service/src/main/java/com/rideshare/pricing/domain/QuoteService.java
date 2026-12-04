package com.rideshare.pricing.domain;

import com.rideshare.common.geo.GeoUtils;
import com.rideshare.pricing.config.PricingProperties;
import com.rideshare.proto.location.VehicleType;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;

@Service
public class QuoteService {

    private final SurgeEngine surgeEngine;
    private final FareCalculator fareCalculator;
    private final PricingProperties props;
    private final Clock clock;

    public QuoteService(SurgeEngine surgeEngine, PricingProperties props, Clock clock) {
        this.surgeEngine = surgeEngine;
        this.fareCalculator = new FareCalculator(props);
        this.props = props;
        this.clock = clock;
    }

    public record Quote(String quoteId, VehicleType vehicleType, String zone, double surgeMultiplier,
                        double distanceKm, int durationMinutes, BigDecimal baseFare, BigDecimal totalFare,
                        String currency, Instant expiresAt) {
    }

    public Quote quote(VehicleType type, double pickupLat, double pickupLon, double dropoffLat, double dropoffLon) {
        GeoUtils.validate(pickupLat, pickupLon);
        GeoUtils.validate(dropoffLat, dropoffLon);
        // Surge is priced at the pickup zone: that is where the driver shortage is.
        String zone = surgeEngine.zoneOf(type, pickupLat, pickupLon);
        double surge = surgeEngine.currentMultiplier(zone);
        FareCalculator.Fare fare = fareCalculator.calculate(type, pickupLat, pickupLon, dropoffLat, dropoffLon, surge);
        return new Quote(UUID.randomUUID().toString(), type, zone, surge, fare.distanceKm(), fare.durationMinutes(),
                fare.baseFare(), fare.totalFare(), props.currency(), clock.instant().plus(props.quoteTtl()));
    }
}
