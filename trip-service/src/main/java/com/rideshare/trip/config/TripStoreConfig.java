package com.rideshare.trip.config;

import com.rideshare.trip.domain.InMemoryTripRepository;
import com.rideshare.trip.domain.RedisTripRepository;
import com.rideshare.trip.domain.TripRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;

/**
 * {@code trips.store=redis} (default) keeps trips across restarts; {@code memory} is for quick experiments.
 * {@code trips.retention-days} (TRIP_RETENTION_DAYS): how long a finished ride is kept, then deleted.
 */
@Configuration
public class TripStoreConfig {

    @Bean
    TripRepository tripRepository(@Value("${trips.store:redis}") String store, StringRedisTemplate redis,
                                  @Value("${trips.retention-days:90}") int retentionDays) {
        if (retentionDays < 1) throw new IllegalStateException("TRIP_RETENTION_DAYS must be at least 1");
        return "memory".equalsIgnoreCase(store) ? new InMemoryTripRepository()
                : new RedisTripRepository(redis, java.time.Duration.ofDays(retentionDays));
    }
}
