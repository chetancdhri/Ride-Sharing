package com.rideshare.pricing.domain;

import com.rideshare.common.geo.GeoUtils;
import com.rideshare.pricing.config.PricingProperties;
import com.rideshare.proto.location.VehicleType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;

/**
 * Recomputes surge for every active zone on a fixed cadence, decoupled from both the event
 * firehose and quote traffic: quotes are an O(1) Redis GET, and the multiplier changes at a
 * predictable rate instead of jumping on every request.
 *
 * <p>With several replicas each one recomputes the same zones. That is safe (same inputs, last
 * write wins) but redundant; at scale you would shard zones across replicas or elect a leader.
 */
@Service
public class SurgeEngine {

    private static final Logger log = LoggerFactory.getLogger(SurgeEngine.class);

    private final SurgeRepository repository;
    private final PricingProperties props;
    private final SurgeCalculator calculator;
    private final Clock clock;

    public SurgeEngine(SurgeRepository repository, PricingProperties props, Clock clock) {
        this.repository = repository;
        this.props = props;
        this.calculator = new SurgeCalculator(props.surge());
        this.clock = clock;
    }

    public String zoneOf(VehicleType type, double lat, double lon) {
        return type.name() + ":" + GeoUtils.geohash(lat, lon, props.surge().zonePrecision());
    }

    public double currentMultiplier(String zone) {
        return repository.multiplier(zone);
    }

    @Scheduled(fixedDelayString = "${pricing.surge.recompute-interval:PT10S}")
    public void recomputeAll() {
        long now = clock.millis();
        long demandSince = now - props.surge().demandWindow().toMillis();
        long supplySince = now - props.surge().supplyWindow().toMillis();
        long activeSince = now - Math.max(props.surge().demandWindow().toMillis(),
                props.surge().supplyWindow().toMillis());
        for (String zone : repository.activeZones(activeSince)) {
            long demand = repository.demand(zone, demandSince);
            long supply = repository.supply(zone, supplySince);
            double previous = repository.multiplier(zone);
            double next = calculator.next(previous, demand, supply);
            repository.saveMultiplier(zone, next, props.surge().demandWindow().multipliedBy(2));
            if (next != previous) {
                log.info("Surge zone={} demand={} supply={} multiplier {} -> {}", zone, demand, supply, previous, next);
            }
        }
    }
}
