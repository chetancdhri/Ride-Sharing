package com.rideshare.trip.config;

import com.rideshare.trip.domain.InMemoryTripRepository;
import com.rideshare.trip.domain.RedisTripRepository;
import com.rideshare.trip.domain.TripRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;

/** {@code trips.store=redis} (default) keeps trips across restarts; {@code memory} is for quick experiments. */
@Configuration
public class TripStoreConfig {

    @Bean
    TripRepository tripRepository(@Value("${trips.store:redis}") String store, StringRedisTemplate redis) {
        return "memory".equalsIgnoreCase(store) ? new InMemoryTripRepository() : new RedisTripRepository(redis);
    }
}
