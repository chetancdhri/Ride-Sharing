package com.rideshare.trip.events;

import com.rideshare.common.events.RideMatchFailedEvent;
import com.rideshare.common.events.RideMatchedEvent;
import com.rideshare.common.events.RideOfferedEvent;
import com.rideshare.common.events.Topics;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.trip.domain.TripService;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
public class MatchResultListener {

    private final TripService tripService;

    public MatchResultListener(TripService tripService) {
        this.tripService = tripService;
    }

    @KafkaListener(topics = Topics.RIDE_MATCHED)
    public void onMatched(String payload) {
        RideMatchedEvent e = EventJson.read(payload, RideMatchedEvent.class);
        tripService.onDriverMatched(e.tripId(), e.driverId(), e.etaMinutes());
    }

    @KafkaListener(topics = Topics.RIDE_OFFERED)
    public void onOffered(String payload) {
        tripService.onOffered(EventJson.read(payload, RideOfferedEvent.class));
    }

    @KafkaListener(topics = Topics.RIDE_MATCH_FAILED)
    public void onMatchFailed(String payload) {
        RideMatchFailedEvent e = EventJson.read(payload, RideMatchFailedEvent.class);
        tripService.onMatchFailed(e.tripId(), e.reason().name());
    }
}
