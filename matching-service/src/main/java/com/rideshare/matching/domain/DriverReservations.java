package com.rideshare.matching.domain;

import com.rideshare.matching.config.MatchingProperties;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Prevents two concurrent matchers (different partitions / replicas) from assigning the same driver.
 * SET NX EX is atomic, so exactly one trip wins a driver.
 */
@Component
public class DriverReservations {

    /** Delete only if we still own the lock: never release a reservation another trip now holds. */
    private static final DefaultRedisScript<Long> RELEASE_IF_OWNER = new DefaultRedisScript<>(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
            Long.class);

    private final StringRedisTemplate redis;
    private final MatchingProperties props;

    public DriverReservations(StringRedisTemplate redis, MatchingProperties props) {
        this.redis = redis;
        this.props = props;
    }

    private static String key(String driverId) {
        return "match:driver-lock:" + driverId;
    }

    /** True if this trip now holds the driver (including when it already did, e.g. on redelivery). */
    public boolean tryReserve(String driverId, String tripId) {
        Boolean won = redis.opsForValue().setIfAbsent(key(driverId), tripId, props.lockTtl());
        if (Boolean.TRUE.equals(won)) {
            return true;
        }
        return tripId.equals(redis.opsForValue().get(key(driverId)));
    }

    public boolean release(String driverId, String tripId) {
        Long n = redis.execute(RELEASE_IF_OWNER, List.of(key(driverId)), tripId);
        return n != null && n == 1;
    }
}
