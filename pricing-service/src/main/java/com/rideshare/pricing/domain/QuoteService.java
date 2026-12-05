package com.rideshare.pricing.domain;

import com.rideshare.common.geo.GeoUtils;
import com.rideshare.pricing.config.PricingProperties;
import com.rideshare.pricing.routing.Route;
import com.rideshare.pricing.routing.RouteService;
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
    private final RouteService routes;
    private final Clock clock;

    public QuoteService(SurgeEngine surgeEngine, RouteService routes, PricingProperties props, Clock clock) {
        this.surgeEngine = surgeEngine;
        this.routes = routes;
        this.fareCalculator = new FareCalculator(props);
        this.props = props;
        this.clock = clock;
    }

    public record Quote(String quoteId, VehicleType vehicleType, String zone, double surgeMultiplier,
                        double distanceKm, int durationMinutes, BigDecimal baseFare, BigDecimal totalFare,
                        String currency, Instant expiresAt, String routeSource) {
    }

    public Quote quote(VehicleType type, double pickupLat, double pickupLon, double dropoffLat, double dropoffLon) {
        GeoUtils.validate(pickupLat, pickupLon);
        GeoUtils.validate(dropoffLat, dropoffLon);
        // Surge is priced at the pickup zone: that is where the driver shortage is.
        String zone = surgeEngine.zoneOf(type, pickupLat, pickupLon);
        double surge = surgeEngine.currentMultiplier(zone);
        // Fares follow the actual road distance and driving time when the routing engine is reachable.
        Route route = routes.route(pickupLat, pickupLon, dropoffLat, dropoffLon);
        FareCalculator.Fare fare = route.estimated()
                ? fareCalculator.calculate(type, route.distanceKm(), surge)
                : fareCalculator.calculate(type, route.distanceKm(), route.durationMinutes(), surge);
        return new Quote(UUID.randomUUID().toString(), type, zone, surge, fare.distanceKm(), fare.durationMinutes(),
                fare.baseFare(), fare.totalFare(), props.currency(), clock.instant().plus(props.quoteTtl()),
                route.source());
    }
}
