package com.rideshare.matching.domain;

import com.rideshare.common.events.RideMatchFailedEvent;
import com.rideshare.common.events.RideMatchedEvent;
import com.rideshare.common.events.RideRequestedEvent;
import com.rideshare.common.events.Topics;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.matching.client.LocationClient;
import com.rideshare.matching.client.LocationUnavailableException;
import com.rideshare.matching.config.MatchingProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

@Service
public class MatchingService {

    private static final Logger log = LoggerFactory.getLogger(MatchingService.class);
    private static final Duration RESULT_TTL = Duration.ofHours(24);

    private final LocationClient locationClient;
    private final DriverReservations reservations;
    private final KafkaTemplate<String, String> kafka;
    private final StringRedisTemplate redis;
    private final MatchingProperties props;
    private final DriverRanker ranker;
    private final Clock clock;

    public MatchingService(LocationClient locationClient, DriverReservations reservations,
                           KafkaTemplate<String, String> kafka, StringRedisTemplate redis,
                           MatchingProperties props, Clock clock) {
        this.locationClient = locationClient;
        this.reservations = reservations;
        this.kafka = kafka;
        this.redis = redis;
        this.props = props;
        this.ranker = new DriverRanker(props.ratingWeight());
        this.clock = clock;
    }

    public sealed interface Outcome permits Matched, NoDrivers, Unavailable, Duplicate {
    }

    public record Matched(String driverId) implements Outcome {
    }

    public record NoDrivers() implements Outcome {
    }

    public record Unavailable() implements Outcome {
    }

    public record Duplicate() implements Outcome {
    }

    /**
     * Idempotent: Kafka gives at-least-once delivery, so the same request can arrive twice
     * (consumer crash before offset commit, rebalance). A per-trip result key short-circuits repeats,
     * and the reservation lock is re-entrant for the same trip.
     */
    public Outcome match(RideRequestedEvent request) {
        String resultKey = "match:result:" + request.tripId();
        if (Boolean.TRUE.equals(redis.hasKey(resultKey))) {
            log.info("Trip {} already processed, skipping duplicate", request.tripId());
            return new Duplicate();
        }

        Optional<Matched> matched;
        try {
            matched = findAndReserve(request);
        } catch (LocationUnavailableException e) {
            // Degrade explicitly: tell the rider now rather than leave the trip hanging.
            publish(Topics.RIDE_MATCH_FAILED, request.tripId(), new RideMatchFailedEvent(newId(), clock.instant(),
                    request.tripId(), RideMatchFailedEvent.Reason.LOCATION_SERVICE_UNAVAILABLE));
            redis.opsForValue().set(resultKey, "UNAVAILABLE", RESULT_TTL);
            return new Unavailable();
        }

        if (matched.isPresent()) {
            redis.opsForValue().set(resultKey, matched.get().driverId(), RESULT_TTL);
            return matched.get();
        }
        publish(Topics.RIDE_MATCH_FAILED, request.tripId(), new RideMatchFailedEvent(newId(), clock.instant(),
                request.tripId(), RideMatchFailedEvent.Reason.NO_DRIVERS_AVAILABLE));
        redis.opsForValue().set(resultKey, "NONE", RESULT_TTL);
        log.info("No driver for trip {}", request.tripId());
        return new NoDrivers();
    }

    private Optional<Matched> findAndReserve(RideRequestedEvent request) {
        for (double radius : props.searchRadiiKm()) {
            List<Candidate> candidates = locationClient.findNearby(request.pickupLat(), request.pickupLon(),
                    radius, request.vehicleType(), props.candidateLimit());
            for (Candidate c : ranker.rank(candidates)) {
                if (!reservations.tryReserve(c.driverId(), request.tripId())) {
                    continue; // another trip grabbed this driver a moment ago
                }
                int eta = (int) Math.max(1, Math.ceil(c.distanceKm() / props.etaSpeedKmh() * 60));
                try {
                    publish(Topics.RIDE_MATCHED, request.tripId(), new RideMatchedEvent(newId(), clock.instant(),
                            request.tripId(), c.driverId(), c.latitude(), c.longitude(), c.distanceKm(), eta));
                } catch (RuntimeException e) {
                    reservations.release(c.driverId(), request.tripId());
                    throw e; // let the Kafka error handler retry the whole request
                }
                log.info("Matched trip {} -> driver {} ({} km, radius {} km, eta {} min)",
                        request.tripId(), c.driverId(), c.distanceKm(), radius, eta);
                return Optional.of(new Matched(c.driverId()));
            }
        }
        return Optional.empty();
    }

    /** Synchronous send: the input offset must not be committed before the outcome is durable. */
    private void publish(String topic, String key, Object event) {
        try {
            kafka.send(topic, key, EventJson.write(event)).get(5, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted publishing to " + topic, e);
        } catch (ExecutionException | TimeoutException e) {
            throw new IllegalStateException("Failed publishing to " + topic, e);
        }
    }

    private static String newId() {
        return UUID.randomUUID().toString();
    }
}
