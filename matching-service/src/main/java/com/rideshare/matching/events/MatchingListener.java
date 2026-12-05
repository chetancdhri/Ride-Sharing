package com.rideshare.matching.events;

import com.rideshare.common.events.OfferDeclinedEvent;
import com.rideshare.common.events.RideRequestedEvent;
import com.rideshare.common.events.Topics;
import com.rideshare.common.events.TripEndedEvent;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.matching.domain.DriverReservations;
import com.rideshare.matching.domain.MatchingService;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
public class MatchingListener {

    private final MatchingService matchingService;
    private final DriverReservations reservations;

    public MatchingListener(MatchingService matchingService, DriverReservations reservations) {
        this.matchingService = matchingService;
        this.reservations = reservations;
    }

    /** Partitioned by tripId; listener concurrency gives parallel matching across partitions. */
    @KafkaListener(topics = Topics.RIDE_REQUESTED, concurrency = "${matching.listener-concurrency:3}")
    public void onRideRequested(String payload) {
        matchingService.match(EventJson.read(payload, RideRequestedEvent.class));
    }

    @KafkaListener(topics = Topics.OFFER_DECLINED, concurrency = "${matching.listener-concurrency:3}")
    public void onOfferDeclined(String payload) {
        matchingService.onOfferDeclined(EventJson.read(payload, OfferDeclinedEvent.class));
    }

    /** Free the driver right away instead of waiting for the reservation TTL. */
    @KafkaListener(topics = Topics.TRIP_ENDED)
    public void onTripEnded(String payload) {
        TripEndedEvent event = EventJson.read(payload, TripEndedEvent.class);
        if (event.driverId() != null) {
            reservations.release(event.driverId(), event.tripId());
        }
    }
}
