package com.rideshare.pricing.events;

import com.rideshare.common.events.DriverLocationUpdatedEvent;
import com.rideshare.common.events.DriverStatus;
import com.rideshare.common.events.RideRequestedEvent;
import com.rideshare.common.events.Topics;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.pricing.domain.SurgeEngine;
import com.rideshare.pricing.domain.SurgeRepository;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/** Turns the event streams into per-zone demand and supply counters. */
@Component
public class SupplyDemandListener {

    private final SurgeRepository repository;
    private final SurgeEngine surgeEngine;

    public SupplyDemandListener(SurgeRepository repository, SurgeEngine surgeEngine) {
        this.repository = repository;
        this.surgeEngine = surgeEngine;
    }

    @KafkaListener(topics = Topics.RIDE_REQUESTED)
    public void onRideRequested(String payload) {
        RideRequestedEvent e = EventJson.read(payload, RideRequestedEvent.class);
        String zone = surgeEngine.zoneOf(e.vehicleType(), e.pickupLat(), e.pickupLon());
        repository.recordDemand(zone, e.eventId(), e.occurredAt().toEpochMilli());
    }

    @KafkaListener(topics = Topics.DRIVER_LOCATION)
    public void onDriverLocation(String payload) {
        DriverLocationUpdatedEvent e = EventJson.read(payload, DriverLocationUpdatedEvent.class);
        String zone = surgeEngine.zoneOf(e.vehicleType(), e.latitude(), e.longitude());
        if (e.status() == DriverStatus.AVAILABLE) {
            repository.recordSupply(zone, e.driverId(), e.occurredAt().toEpochMilli());
        } else {
            repository.removeSupply(zone, e.driverId());
        }
    }
}
