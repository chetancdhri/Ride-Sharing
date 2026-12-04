package com.rideshare.pricing.domain;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Repository;

import java.time.Duration;
import java.util.Set;

/**
 * Sliding-window counters on Redis sorted sets (score = event time in millis):
 * <pre>
 *   surge:demand:{zone}      member = ride-request eventId  (ZADD is idempotent on redelivery)
 *   surge:supply:{zone}      member = driverId              (re-ping just refreshes the score)
 *   surge:multiplier:{zone}  current smoothed multiplier, with TTL
 *   surge:zones              ZSET of zones with recent activity
 * </pre>
 * A zone id is "{vehicleType}:{geohash}" because cars cannot absorb bike-courier demand.
 */
@Repository
public class SurgeRepository {

    private static final String ZONES = "surge:zones";

    private final StringRedisTemplate redis;

    public SurgeRepository(StringRedisTemplate redis) {
        this.redis = redis;
    }

    public void recordDemand(String zone, String eventId, long atMillis) {
        redis.opsForZSet().add("surge:demand:" + zone, eventId, atMillis);
        redis.opsForZSet().add(ZONES, zone, atMillis);
    }

    public void recordSupply(String zone, String driverId, long atMillis) {
        redis.opsForZSet().add("surge:supply:" + zone, driverId, atMillis);
        redis.opsForZSet().add(ZONES, zone, atMillis);
    }

    /** Drops a driver from a zone's supply immediately, e.g. when it goes BUSY or OFFLINE. */
    public void removeSupply(String zone, String driverId) {
        redis.opsForZSet().remove("surge:supply:" + zone, driverId);
    }

    public Set<String> activeZones(long sinceMillis) {
        Set<String> zones = redis.opsForZSet().rangeByScore(ZONES, sinceMillis, Double.MAX_VALUE);
        redis.opsForZSet().removeRangeByScore(ZONES, 0, sinceMillis - 1);
        return zones == null ? Set.of() : zones;
    }

    /** Trims entries older than the window, then counts what is left. */
    public long demand(String zone, long sinceMillis) {
        return countWindow("surge:demand:" + zone, sinceMillis);
    }

    public long supply(String zone, long sinceMillis) {
        return countWindow("surge:supply:" + zone, sinceMillis);
    }

    public double multiplier(String zone) {
        String v = redis.opsForValue().get("surge:multiplier:" + zone);
        return v == null ? 1.0 : Double.parseDouble(v);
    }

    public void saveMultiplier(String zone, double multiplier, Duration ttl) {
        redis.opsForValue().set("surge:multiplier:" + zone, Double.toString(multiplier), ttl);
    }

    private long countWindow(String key, long sinceMillis) {
        redis.opsForZSet().removeRangeByScore(key, 0, sinceMillis - 1);
        Long n = redis.opsForZSet().zCard(key);
        return n == null ? 0 : n;
    }
}
