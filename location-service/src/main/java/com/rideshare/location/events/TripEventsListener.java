package com.rideshare.location.events;

import com.rideshare.common.events.RideMatchedEvent;
import com.rideshare.common.events.Topics;
import com.rideshare.common.events.TripEndedEvent;
import com.rideshare.common.events.TripRatedEvent;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.location.domain.LocationService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/**
 * Keeps driver availability in sync with the trip lifecycle. Handlers are idempotent and tolerate
 * reordering across the two topics (see {@code DriverGeoRepository#ASSIGN_TRIP}), so at-least-once
 * delivery, consumer lag and replays after a rebalance are all safe.
 */
@Component
public class TripEventsListener {

    private static final Logger log = LoggerFactory.getLogger(TripEventsListener.class);

    private final LocationService locationService;

    public TripEventsListener(LocationService locationService) {
        this.locationService = locationService;
    }

    @KafkaListener(topics = Topics.RIDE_MATCHED)
    public void onMatched(String payload) {
        RideMatchedEvent event = EventJson.read(payload, RideMatchedEvent.class);
        var result = locationService.assignTrip(event.driverId(), event.tripId());
        log.info("Driver {} BUSY for trip {}: {}", event.driverId(), event.tripId(), result);
    }

    @KafkaListener(topics = Topics.TRIP_RATED)
    public void onRated(String payload) {
        TripRatedEvent event = EventJson.read(payload, TripRatedEvent.class);
        locationService.addRating(event.driverId(), event.tripId(), event.stars()).ifPresentOrElse(
                avg -> log.info("Driver {} rated {} for trip {}; average now {}", event.driverId(), event.stars(), event.tripId(), avg),
                () -> log.info("Rating for trip {} ignored (duplicate or unknown driver {})", event.tripId(), event.driverId()));
    }

    @KafkaListener(topics = Topics.TRIP_ENDED)
    public void onTripEnded(String payload) {
        TripEndedEvent event = EventJson.read(payload, TripEndedEvent.class);
        if (event.driverId() != null) {
            var result = locationService.releaseTrip(event.driverId(), event.tripId());
            log.info("Driver {} released from trip {} ({}): {}", event.driverId(), event.tripId(), event.outcome(), result);
        }
    }
}
