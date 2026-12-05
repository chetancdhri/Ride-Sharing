package com.rideshare.matching.domain;

import com.rideshare.common.events.OfferDeclinedEvent;
import com.rideshare.common.events.RideMatchFailedEvent;
import com.rideshare.common.events.RideOfferedEvent;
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
import java.util.Set;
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

    /** The trip was offered to this driver; they accept or decline in the driver app. */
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
        // Kept so the trip can be offered to the next driver if this one declines.
        redis.opsForValue().set(requestKey(request.tripId()), EventJson.write(request), RESULT_TTL);
        return offerNext(request, resultKey);
    }

    /**
     * The offered driver declined or let the offer run out: free them and offer the trip to the next-best
     * driver, never to one who already passed on it. Gives up after {@code maxOffers} drivers.
     */
    public Outcome onOfferDeclined(OfferDeclinedEvent event) {
        String declinedKey = "match:declined:" + event.tripId();
        Long added = redis.opsForSet().add(declinedKey, event.driverId());
        if (added == null || added == 0) {
            return new Duplicate(); // redelivered event, already handled
        }
        redis.expire(declinedKey, RESULT_TTL);
        reservations.release(event.driverId(), event.tripId());
        String json = redis.opsForValue().get(requestKey(event.tripId()));
        if (json == null) {
            log.warn("Offer for unknown trip {} declined; nothing to re-offer", event.tripId());
            return new Duplicate();
        }
        RideRequestedEvent request = EventJson.read(json, RideRequestedEvent.class);
        Long passed = redis.opsForSet().size(declinedKey);
        log.info("Driver {} {} trip {} ({} so far)", event.driverId(),
                event.reason() == OfferDeclinedEvent.Reason.EXPIRED ? "did not answer" : "declined", event.tripId(), passed);
        if (passed != null && passed >= props.maxOffers()) {
            return noDrivers(request, "match:result:" + event.tripId());
        }
        return offerNext(request, "match:result:" + event.tripId());
    }

    private Outcome offerNext(RideRequestedEvent request, String resultKey) {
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
        return noDrivers(request, resultKey);
    }

    private Outcome noDrivers(RideRequestedEvent request, String resultKey) {
        publish(Topics.RIDE_MATCH_FAILED, request.tripId(), new RideMatchFailedEvent(newId(), clock.instant(),
                request.tripId(), RideMatchFailedEvent.Reason.NO_DRIVERS_AVAILABLE));
        redis.opsForValue().set(resultKey, "NONE", RESULT_TTL);
        log.info("No driver for trip {}", request.tripId());
        return new NoDrivers();
    }

    private Optional<Matched> findAndReserve(RideRequestedEvent request) {
        Set<String> declined = Optional.ofNullable(redis.opsForSet().members("match:declined:" + request.tripId()))
                .orElse(Set.of());
        int attempt = declined.size() + 1;
        for (double radius : props.searchRadiiKm()) {
            List<Candidate> candidates = locationClient.findNearby(request.pickupLat(), request.pickupLon(),
                    radius, request.vehicleType(), props.candidateLimit());
            for (Candidate c : ranker.rank(candidates)) {
                if (declined.contains(c.driverId())) {
                    continue; // already passed on this trip
                }
                if (!reservations.tryReserve(c.driverId(), request.tripId())) {
                    continue; // another trip grabbed this driver a moment ago
                }
                int eta = (int) Math.max(1, Math.ceil(c.distanceKm() / props.etaSpeedKmh() * 60));
                try {
                    publish(Topics.RIDE_OFFERED, request.tripId(), new RideOfferedEvent(newId(), clock.instant(),
                            request.tripId(), c.driverId(), c.distanceKm(), eta,
                            clock.instant().plus(props.offerTimeout()), attempt));
                } catch (RuntimeException e) {
                    reservations.release(c.driverId(), request.tripId());
                    throw e; // let the Kafka error handler retry the whole request
                }
                log.info("Offered trip {} to driver {} (offer {}, {} km, radius {} km, eta {} min)",
                        request.tripId(), c.driverId(), attempt, c.distanceKm(), radius, eta);
                return Optional.of(new Matched(c.driverId()));
            }
        }
        return Optional.empty();
    }

    private static String requestKey(String tripId) {
        return "match:request:" + tripId;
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
