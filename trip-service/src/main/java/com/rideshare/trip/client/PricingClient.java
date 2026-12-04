package com.rideshare.trip.client;

import com.rideshare.proto.location.VehicleType;
import com.rideshare.trip.domain.FareQuote;
import com.rideshare.trip.domain.GeoPoint;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.annotation.CircuitBreaker;
import io.github.resilience4j.retry.annotation.Retry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;

/**
 * Synchronous REST call on the rider's request path, so it is latency-critical:
 * connect/read timeouts (see {@code PricingClientConfig}) + Retry + CircuitBreaker + fallback.
 */
@Component
public class PricingClient {

    private static final Logger log = LoggerFactory.getLogger(PricingClient.class);

    private final RestClient pricingRestClient;
    private final FallbackFareEstimator fallback;

    public PricingClient(RestClient pricingRestClient, FallbackFareEstimator fallback) {
        this.pricingRestClient = pricingRestClient;
        this.fallback = fallback;
    }

    record QuoteResponse(String quoteId, BigDecimal totalFare, String currency, double surgeMultiplier,
                         double distanceKm, int durationMinutes) {
    }

    @Retry(name = "pricing", fallbackMethod = "fallbackQuote")
    @CircuitBreaker(name = "pricing")
    public FareQuote quote(VehicleType type, GeoPoint pickup, GeoPoint dropoff) {
        QuoteResponse r = pricingRestClient.get()
                .uri(u -> u.path("/api/v1/pricing/quote")
                        .queryParam("pickupLat", pickup.lat()).queryParam("pickupLon", pickup.lon())
                        .queryParam("dropoffLat", dropoff.lat()).queryParam("dropoffLon", dropoff.lon())
                        .queryParam("vehicleType", type.name())
                        .build())
                .retrieve()
                .body(QuoteResponse.class);
        if (r == null) {
            throw new PricingUnavailableException("Empty quote response");
        }
        return new FareQuote(r.totalFare(), r.currency(), r.surgeMultiplier(), r.distanceKm(),
                r.durationMinutes(), false);
    }

    @SuppressWarnings("unused") // invoked reflectively by Resilience4j
    private FareQuote fallbackQuote(VehicleType type, GeoPoint pickup, GeoPoint dropoff, Throwable cause) {
        if (cause instanceof HttpClientErrorException e) {
            throw e; // 4xx = our bad request, not an outage: do not hide it behind a fallback price
        }
        if (cause instanceof CallNotPermittedException) {
            log.warn("pricing circuit OPEN, using fallback fare");
        } else {
            log.warn("pricing-service failed ({}), using fallback fare", cause.toString());
        }
        return fallback.estimate(type, pickup, dropoff);
    }
}
