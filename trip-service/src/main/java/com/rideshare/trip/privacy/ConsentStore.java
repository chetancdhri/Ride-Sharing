package com.rideshare.trip.privacy;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.Map;

/** Proof that a person accepted the Terms and Privacy Policy (which version, when): consent:{subject}. */
@Component
public class ConsentStore {

    private final StringRedisTemplate redis;
    private final Clock clock;

    public ConsentStore(StringRedisTemplate redis) {
        this.redis = redis;
        this.clock = Clock.systemUTC();
    }

    public void record(String subject) {
        redis.opsForHash().putAll(key(subject), Map.of(
                "policyVersion", LegalProperties.POLICY_VERSION,
                "acceptedAt", clock.instant().toString()));
    }

    public Map<Object, Object> get(String subject) {
        return redis.opsForHash().entries(key(subject));
    }

    public void forget(String subject) {
        redis.delete(key(subject));
    }

    private static String key(String subject) {
        return "consent:" + subject;
    }
}
