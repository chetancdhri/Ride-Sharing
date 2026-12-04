package com.rideshare.matching.client;

import com.rideshare.matching.config.MatchingProperties;
import com.rideshare.matching.domain.Candidate;
import com.rideshare.proto.location.LocationServiceGrpc;
import com.rideshare.proto.location.NearbyDriversRequest;
import com.rideshare.proto.location.VehicleType;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.annotation.CircuitBreaker;
import io.github.resilience4j.retry.annotation.Retry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * gRPC client for location-service with layered fault tolerance:
 * <ol>
 *   <li>a per-call <b>deadline</b> bounds latency (gRPC propagates it to the server),</li>
 *   <li>{@code @Retry} (outermost) retries transient failures with exponential back-off + jitter,</li>
 *   <li>{@code @CircuitBreaker} fails fast once location-service looks unhealthy, so a sick
 *       dependency is not hammered and Kafka consumer threads are not tied up waiting on it.</li>
 * </ol>
 * Resilience4j's default aspect order is Retry(CircuitBreaker(call)); an open breaker throws
 * CallNotPermittedException, which the retry config ignores, so we fall back immediately.
 */
@Component
public class LocationClient {

    private static final Logger log = LoggerFactory.getLogger(LocationClient.class);

    private final LocationServiceGrpc.LocationServiceBlockingStub stub;
    private final MatchingProperties props;

    public LocationClient(LocationServiceGrpc.LocationServiceBlockingStub stub, MatchingProperties props) {
        this.stub = stub;
        this.props = props;
    }

    @Retry(name = "location", fallbackMethod = "unavailable")
    @CircuitBreaker(name = "location")
    public List<Candidate> findNearby(double lat, double lon, double radiusKm, VehicleType type, int limit) {
        var response = stub.withDeadlineAfter(props.locationDeadline().toMillis(), TimeUnit.MILLISECONDS)
                .findNearbyDrivers(NearbyDriversRequest.newBuilder()
                        .setLatitude(lat).setLongitude(lon).setRadiusKm(radiusKm)
                        .setLimit(limit).setVehicleType(type).build());
        return response.getDriversList().stream()
                .map(d -> new Candidate(d.getDriverId(), d.getLatitude(), d.getLongitude(),
                        d.getDistanceKm(), d.getRating()))
                .toList();
    }

    @SuppressWarnings("unused") // invoked reflectively by Resilience4j
    private List<Candidate> unavailable(double lat, double lon, double radiusKm, VehicleType type, int limit,
                                        Throwable cause) {
        if (cause instanceof CallNotPermittedException) {
            log.warn("location circuit OPEN, failing fast");
        } else if (!new GrpcTransientFailure().test(cause)) {
            // Non-transient (e.g. INVALID_ARGUMENT): surface it, do not disguise it as an outage.
            if (cause instanceof RuntimeException re) {
                throw re;
            }
        } else {
            log.warn("location-service call failed after retries: {}", cause.toString());
        }
        throw new LocationUnavailableException("location-service unavailable", cause);
    }
}
