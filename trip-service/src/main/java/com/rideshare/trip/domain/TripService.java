package com.rideshare.trip.domain;

import com.rideshare.common.geo.ServiceArea;

import com.rideshare.common.events.OfferDeclinedEvent;
import com.rideshare.common.events.RideMatchedEvent;
import com.rideshare.common.events.RideOfferedEvent;
import com.rideshare.common.events.RideRequestedEvent;
import com.rideshare.common.events.Topics;
import com.rideshare.common.events.TripEndedEvent;
import com.rideshare.common.events.TripRatedEvent;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.proto.location.VehicleType;
import com.rideshare.trip.client.PricingClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Clock;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.NoSuchElementException;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

@Service
public class TripService {

    private static final Logger log = LoggerFactory.getLogger(TripService.class);

    private final TripRepository repository;
    private final PricingClient pricingClient;
    private final KafkaTemplate<String, String> kafka;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final Duration matchTimeout;

    @org.springframework.beans.factory.annotation.Autowired
    public TripService(TripRepository repository, PricingClient pricingClient,
                       KafkaTemplate<String, String> kafka, Clock clock,
                       @Value("${trips.match-timeout:45s}") Duration matchTimeout) {
        this.repository = repository;
        this.pricingClient = pricingClient;
        this.kafka = kafka;
        this.clock = clock;
        this.matchTimeout = matchTimeout;
    }

    public TripService(TripRepository repository, PricingClient pricingClient,
                       KafkaTemplate<String, String> kafka, Clock clock) {
        this(repository, pricingClient, kafka, clock, Duration.ofSeconds(45));
    }

    public Trip request(String riderId, VehicleType vehicleType, GeoPoint pickup, GeoPoint dropoff,
                        PaymentMethod paymentMethod) {
        if (vehicleType == null) {
            vehicleType = VehicleType.AUTO;
        }
        if (paymentMethod == null) {
            paymentMethod = PaymentMethod.CASH;
        }
        ServiceArea.checkRide(pickup.lat(), pickup.lon(), dropoff.lat(), dropoff.lon());
        String otp = String.format("%04d", random.nextInt(10_000));
        FareQuote fare = pricingClient.quote(vehicleType, pickup, dropoff);
        Instant now = clock.instant();
        Trip trip = repository.save(new Trip(UUID.randomUUID().toString(), riderId, vehicleType, pickup,
                dropoff, TripStatus.REQUESTED, fare, paymentMethod, otp, null, null, null, null, null, now, now, 0));

        var event = new RideRequestedEvent(UUID.randomUUID().toString(), now, trip.id(), riderId, vehicleType,
                pickup.lat(), pickup.lon(), dropoff.lat(), dropoff.lon(), fare.surgeMultiplier());
        try {
            // Production: write trip + event in one DB transaction (transactional outbox) and relay
            // with Debezium, so a crash between "saved" and "published" can never lose the request.
            kafka.send(Topics.RIDE_REQUESTED, trip.id(), EventJson.write(event)).get(5, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            repository.delete(trip.id());
            throw new DispatchUnavailableException(e);
        } catch (ExecutionException | TimeoutException e) {
            repository.delete(trip.id());
            throw new DispatchUnavailableException(e);
        }
        log.info("Trip {} requested ({}, {}, fare {} {}, surge x{}{})", trip.id(), vehicleType, paymentMethod,
                fare.totalFare(), fare.currency(), fare.surgeMultiplier(), fare.estimated() ? ", ESTIMATED" : "");
        return trip;
    }

    public Trip get(String tripId) {
        return repository.findById(tripId).orElseThrow(() -> new NoSuchElementException("Trip " + tripId));
    }

    /** Newest first. Any filter left null is ignored; active = not in a terminal state. */
    public java.util.List<Trip> search(String riderId, String driverId, Boolean active, int limit) {
        return repository.search(riderId, driverId, active, limit);
    }

    /** The driver enters the rider's OTP; a wrong code leaves the trip unchanged. */
    public Trip start(String tripId, String otp) {
        return change(tripId, t -> t.start(otp, clock.instant()));
    }

    public Trip complete(String tripId) {
        Trip trip = change(tripId, t -> t.transition(TripStatus.COMPLETED, clock.instant()));
        publishEnded(trip, TripEndedEvent.Outcome.COMPLETED);
        return trip;
    }

    /** The rider cancels any time before the ride starts. */
    public Trip cancel(String tripId) {
        return cancel(tripId, CancelReason.RIDER_CANCELLED);
    }

    /** The rider, or support (SUPPORT_CANCELLED), cancels before the ride starts. */
    public Trip cancel(String tripId, CancelReason reason) {
        Trip trip = change(tripId, t -> t.cancel(reason.name(), clock.instant()));
        // Cancelled while still offered: the offered driver must be freed too.
        publishEnded(trip.driverId() == null && trip.offer() != null ? trip.withDriver(trip.offer().driverId()) : trip,
                TripEndedEvent.Outcome.CANCELLED);
        return trip;
    }

    /** Trips currently offered to this driver, waiting for them to accept or decline. */
    public java.util.List<Trip> offersFor(String driverId) {
        Instant now = clock.instant();
        return repository.search(null, null, true, 200).stream()
                .filter(t -> t.status() == TripStatus.REQUESTED && t.offer() != null
                        && driverId.equals(t.offer().driverId()) && !t.offer().expired(now))
                .toList();
    }

    /** Applies ride.offered from matching. */
    public void onOffered(RideOfferedEvent e) {
        var current = repository.findById(e.tripId());
        if (current.isEmpty()) {
            log.warn("ride.offered for unknown trip {}", e.tripId());
            return;
        }
        Trip t = current.get();
        if (t.status().isTerminal()) {
            // The rider cancelled, or the booking timed out, while matching was choosing: free the driver.
            publishEnded(t.withDriver(e.driverId()), TripEndedEvent.Outcome.CANCELLED);
            return;
        }
        if (t.offer() != null && t.offer().driverId().equals(e.driverId())) {
            return; // duplicate delivery
        }
        Offer offer = new Offer(e.driverId(), e.distanceKm(), e.etaMinutes(), e.expiresAt(), e.attempt());
        try {
            repository.update(e.tripId(), x -> x.offerTo(offer, clock.instant()));
            log.info("Trip {} offered to driver {} (offer {})", e.tripId(), e.driverId(), e.attempt());
        } catch (IllegalTransitionException ex) {
            log.warn("Ignoring ride.offered: {}", ex.getMessage());
        }
    }

    /** The driver accepts in time: assigned, and ride.matched tells location-service to mark them BUSY. */
    public Trip accept(String tripId, String driverId) {
        Trip trip = change(tripId, t -> t.acceptOffer(driverId, clock.instant()));
        var event = new RideMatchedEvent(UUID.randomUUID().toString(), clock.instant(), trip.id(), driverId, 0, 0,
                0, trip.pickupEtaMinutes());
        kafka.send(Topics.RIDE_MATCHED, trip.id(), EventJson.write(event));
        log.info("Driver {} accepted trip {}", driverId, tripId);
        return trip;
    }

    /** The driver says no: matching offers the trip to the next driver. */
    public Trip decline(String tripId, String driverId) {
        Trip trip = change(tripId, t -> t.withdrawOffer(driverId, clock.instant()));
        publishDeclined(tripId, driverId, OfferDeclinedEvent.Reason.DECLINED);
        return trip;
    }

    /** Offers nobody answered in time go to the next driver. */
    @Scheduled(fixedDelayString = "PT1S", initialDelayString = "PT5S")
    public void expireOffers() {
        Instant now = clock.instant();
        for (Trip t : repository.search(null, null, true, 200)) {
            if (t.status() != TripStatus.REQUESTED || t.offer() == null || !t.offer().expired(now)) {
                continue;
            }
            String driverId = t.offer().driverId();
            try {
                repository.update(t.id(), x -> x.offer() != null && x.offer().driverId().equals(driverId)
                        && x.status() == TripStatus.REQUESTED ? x.withdrawOffer(driverId, clock.instant()) : x);
                publishDeclined(t.id(), driverId, OfferDeclinedEvent.Reason.EXPIRED);
                log.info("Driver {} did not answer the offer for trip {} in time", driverId, t.id());
            } catch (RuntimeException e) {
                log.warn("Could not expire offer on trip {}: {}", t.id(), e.getMessage());
            }
        }
    }

    private void publishDeclined(String tripId, String driverId, OfferDeclinedEvent.Reason reason) {
        kafka.send(Topics.OFFER_DECLINED, tripId,
                EventJson.write(new OfferDeclinedEvent(UUID.randomUUID().toString(), clock.instant(), tripId, driverId, reason)));
    }

    /**
     * The assigned driver cancels because the rider never came to the pickup. Only the trip's own driver can,
     * and only before the ride has started.
     */
    public Trip cancelByDriver(String tripId, String driverId) {
        Trip trip = change(tripId, t -> {
            if (driverId == null || !driverId.equals(t.driverId())) {
                throw new IllegalTransitionException("Only the assigned driver can report a no-show on trip " + tripId);
            }
            if (t.status() != TripStatus.DRIVER_ASSIGNED) {
                throw new IllegalTransitionException(tripId, t.status(), TripStatus.CANCELLED);
            }
            return t.cancel(CancelReason.RIDER_NO_SHOW.name(), clock.instant());
        });
        publishEnded(trip, TripEndedEvent.Outcome.CANCELLED);
        return trip;
    }

    /** The rider rates the driver; location-service folds it into the driver's average. */
    public Trip rate(String tripId, int stars) {
        Trip trip = change(tripId, t -> t.rate(stars, clock.instant()));
        var event = new TripRatedEvent(UUID.randomUUID().toString(), clock.instant(), trip.id(), trip.driverId(), stars);
        kafka.send(Topics.TRIP_RATED, trip.driverId(), EventJson.write(event));
        return trip;
    }

    /**
     * A booking whose ride.requested got no answer (matching-service down, event stuck) must not leave the
     * rider staring at "searching" forever: after the timeout it fails visibly and the rider can rebook.
     */
    /**
     * The rider deleted their account: their rides stay (partners' earnings, accounts) but are re-labelled to an
     * anonymous id with pickup and drop reduced to the area. Refused while they have a ride in progress.
     * @return how many rides were anonymised
     */
    public int forgetRider(String riderId) {
        requireNoActive(repository.search(riderId, null, true, 10));
        String anon = "deleted-" + java.util.HexFormat.of().formatHex(randomBytes());
        int n = 0;
        for (Trip t : repository.search(riderId, null, null, 200)) {
            repository.update(t.id(), x -> x.forgetRider(anon, clock.instant()));
            n++;
        }
        repository.dropIndexes(riderId);
        return n;
    }

    /** The partner deleted their account: riders keep the rides in their history, without the partner's id. */
    public int forgetDriver(String driverId) {
        requireNoActive(repository.search(null, driverId, true, 10));
        String anon = "deleted-" + java.util.HexFormat.of().formatHex(randomBytes());
        int n = 0;
        for (Trip t : repository.search(null, driverId, null, 200)) {
            repository.update(t.id(), x -> x.forgetDriver(anon, clock.instant()));
            n++;
        }
        repository.dropIndexes(driverId);
        return n;
    }

    private static void requireNoActive(java.util.List<Trip> active) {
        if (!active.isEmpty()) {
            throw new IllegalTransitionException("Finish or cancel your current ride before deleting your account");
        }
    }

    private byte[] randomBytes() {
        byte[] b = new byte[5];
        random.nextBytes(b);
        return b;
    }

    /** Every 6 hours: drop index entries of rides past the retention period (Redis already deleted the rides). */
    @Scheduled(fixedDelayString = "PT6H", initialDelayString = "PT1M")
    public void pruneExpired() {
        int n = repository.pruneExpired(clock.instant());
        if (n > 0) log.info("Dropped {} expired rides from the index", n);
    }

    @Scheduled(fixedDelayString = "PT10S", initialDelayString = "PT10S")
    public void expireUnmatched() {
        Instant cutoff = clock.instant().minus(matchTimeout);
        for (Trip t : repository.search(null, null, true, 200)) {
            // A live offer means matching is working: drivers get their full time to answer.
            if (t.status() == TripStatus.REQUESTED && t.offer() == null && t.updatedAt().isBefore(cutoff)) {
                try {
                    repository.update(t.id(), x -> x.status() == TripStatus.REQUESTED && x.offer() == null
                            ? x.fail(CancelReason.MATCH_TIMEOUT.name(), clock.instant()) : x);
                    log.warn("Trip {} got no match result within {}; marked NO_DRIVER_FOUND", t.id(), matchTimeout);
                } catch (RuntimeException e) {
                    log.warn("Could not expire trip {}: {}", t.id(), e.getMessage());
                }
            }
        }
    }

    /** Applies ride.matched. Handles the race where the rider cancelled while matching was in flight. */
    public void onDriverMatched(String tripId, String driverId, int etaMinutes) {
        var current = repository.findById(tripId);
        if (current.isEmpty()) {
            log.warn("ride.matched for unknown trip {}", tripId);
            return;
        }
        Trip t = current.get();
        if (driverId.equals(t.driverId())) {
            return; // duplicate delivery
        }
        if (t.status().isTerminal()) {
            // Rider gave up first, or the trip already timed out: hand the driver straight back to the pool.
            log.info("Trip {} is already {} at match time; releasing driver {}", tripId, t.status(), driverId);
            publishEnded(t.withDriver(driverId), TripEndedEvent.Outcome.CANCELLED);
            return;
        }
        try {
            change(tripId, x -> x.assign(driverId, etaMinutes, clock.instant()));
            log.info("Trip {} assigned to driver {} (eta {} min)", tripId, driverId, etaMinutes);
        } catch (IllegalTransitionException e) {
            log.warn("Ignoring ride.matched: {}", e.getMessage());
        }
    }

    public void onMatchFailed(String tripId, String reason) {
        try {
            repository.update(tripId, t -> t.status() == TripStatus.NO_DRIVER_FOUND ? t : t.fail(reason, clock.instant()));
            log.info("Trip {} found no driver: {}", tripId, reason);
        } catch (IllegalTransitionException e) {
            log.warn("Ignoring ride.match-failed: {}", e.getMessage());
        }
    }

    private Trip change(String tripId, java.util.function.UnaryOperator<Trip> op) {
        return repository.update(tripId, op).orElseThrow(() -> new NoSuchElementException("Trip " + tripId));
    }

    private void publishEnded(Trip trip, TripEndedEvent.Outcome outcome) {
        var event = new TripEndedEvent(UUID.randomUUID().toString(), clock.instant(), trip.id(), trip.driverId(), outcome);
        kafka.send(Topics.TRIP_ENDED, trip.id(), EventJson.write(event));
    }

    public static class DispatchUnavailableException extends RuntimeException {
        public DispatchUnavailableException(Throwable cause) {
            super("Dispatch is temporarily unavailable, please retry", cause);
        }
    }
}
