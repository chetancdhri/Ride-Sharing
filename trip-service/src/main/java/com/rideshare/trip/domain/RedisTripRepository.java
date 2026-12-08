package com.rideshare.trip.domain;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.UnaryOperator;

/**
 * Trips in Redis, so they survive restarts and every trip-service replica sees the same data.
 * <pre>
 *   trip:{id}               JSON of the trip (expires TRIP_RETENTION_DAYS after its last change, default 90)
 *   trips:all               ZSET tripId -> createdAt millis
 *   trips:rider:{riderId}   ZSET tripId -> createdAt millis
 *   trips:driver:{driverId} ZSET tripId -> createdAt millis
 *   trips:active            SET of trips not in a terminal state
 * </pre>
 * Updates are optimistic: read, apply the change in Java, then a Lua compare-and-set on the trip's
 * {@code version} writes the trip and its indexes together. A concurrent writer makes the CAS fail and the
 * change is re-applied to the fresh copy, so the state machine always sees the latest trip.
 */
public class RedisTripRepository implements TripRepository {

    static final String ALL = "trips:all";
    static final String ACTIVE = "trips:active";
    public static final Duration DEFAULT_RETENTION = Duration.ofDays(90);
    private static final int MAX_CAS_ATTEMPTS = 20;

    /**
     * KEYS: trip, all, rider index, driver index (or the all index again when there is no driver), active.
     * ARGV: expected version ("new" to insert), json, id, createdAt millis, active (1/0), ttl seconds.
     * Returns 1 when written, 0 on a version conflict.
     */
    private static final DefaultRedisScript<Long> CAS = new DefaultRedisScript<>("""
            local cur = redis.call('GET', KEYS[1])
            if ARGV[1] == 'new' then
              if cur then return 0 end
            else
              if not cur then return 0 end
              if tostring(cjson.decode(cur)['version']) ~= ARGV[1] then return 0 end
            end
            redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[6])
            redis.call('ZADD', KEYS[2], ARGV[4], ARGV[3])
            redis.call('ZADD', KEYS[3], ARGV[4], ARGV[3])
            redis.call('ZADD', KEYS[4], ARGV[4], ARGV[3])
            if ARGV[5] == '1' then redis.call('SADD', KEYS[5], ARGV[3]) else redis.call('SREM', KEYS[5], ARGV[3]) end
            return 1
            """, Long.class);

    private static final ObjectMapper JSON = new ObjectMapper()
            .registerModule(new JavaTimeModule())
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

    private final StringRedisTemplate redis;
    private final Duration retention;

    public RedisTripRepository(StringRedisTemplate redis) {
        this(redis, DEFAULT_RETENTION);
    }

    /** @param retention how long a trip is kept after its last change; then Redis deletes it (data minimisation) */
    public RedisTripRepository(StringRedisTemplate redis, Duration retention) {
        this.redis = redis;
        this.retention = retention;
    }

    static String tripKey(String id) {
        return "trip:" + id;
    }

    @Override
    public Trip save(Trip trip) {
        if (!write(trip, "new")) {
            throw new IllegalStateException("Trip " + trip.id() + " already exists");
        }
        return trip;
    }

    @Override
    public Optional<Trip> findById(String id) {
        return Optional.ofNullable(redis.opsForValue().get(tripKey(id))).map(RedisTripRepository::read);
    }

    @Override
    public Optional<Trip> update(String id, UnaryOperator<Trip> change) {
        for (int attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
            Optional<Trip> current = findById(id);
            if (current.isEmpty()) {
                return Optional.empty();
            }
            Trip before = current.get();
            Trip after = change.apply(before);
            if (after == before) {
                return current; // no-op change
            }
            // The stored version must still be the one the change was computed from.
            if (write(after, Long.toString(before.version()))) {
                return Optional.of(after);
            }
            Thread.onSpinWait();
        }
        throw new IllegalStateException("Trip " + id + " is being updated too often, please retry");
    }

    private boolean write(Trip trip, String expectedVersion) {
        String driverIndex = trip.driverId() == null ? ALL : "trips:driver:" + trip.driverId();
        Long ok = redis.execute(CAS,
                List.of(tripKey(trip.id()), ALL, "trips:rider:" + trip.riderId(), driverIndex, ACTIVE),
                expectedVersion, json(trip), trip.id(), Long.toString(trip.createdAt().toEpochMilli()),
                trip.status().isTerminal() ? "0" : "1", Long.toString(retention.toSeconds()));
        return ok != null && ok == 1L;
    }

    @Override
    public List<Trip> search(String riderId, String driverId, Boolean active, int limit) {
        int max = Math.max(1, Math.min(limit, 200));
        List<String> ids;
        String index;
        if (riderId != null) {
            index = "trips:rider:" + riderId;
            ids = newestFirst(index, 500);
        } else if (driverId != null) {
            index = "trips:driver:" + driverId;
            ids = newestFirst(index, 500);
        } else if (Boolean.TRUE.equals(active)) {
            index = null;
            ids = new ArrayList<>(Objects.requireNonNullElse(redis.opsForSet().members(ACTIVE), Set.<String>of()));
        } else {
            index = ALL;
            ids = newestFirst(ALL, Boolean.FALSE.equals(active) ? 1000 : max);
        }
        if (ids.isEmpty()) {
            return List.of();
        }
        List<String> keys = ids.stream().map(RedisTripRepository::tripKey).toList();
        List<String> values = Objects.requireNonNullElse(redis.opsForValue().multiGet(keys), List.of());
        List<Trip> found = new ArrayList<>();
        List<String> expired = new ArrayList<>();
        for (int i = 0; i < values.size(); i++) {
            String v = values.get(i);
            if (v != null) {
                found.add(read(v));
            } else {
                expired.add(ids.get(i));
            }
        }
        // Trips past the retention period are gone: drop their ids from the index that still listed them.
        if (!expired.isEmpty()) {
            if (index != null) redis.opsForZSet().remove(index, expired.toArray());
            else redis.opsForSet().remove(ACTIVE, expired.toArray());
        }
        return found.stream()
                .filter(t -> riderId == null || riderId.equals(t.riderId()))
                .filter(t -> driverId == null || driverId.equals(t.driverId()))
                .filter(t -> active == null || active != t.status().isTerminal())
                .sorted(Comparator.comparing(Trip::createdAt).reversed())
                .limit(max)
                .toList();
    }

    private List<String> newestFirst(String key, int count) {
        Set<String> ids = redis.opsForZSet().reverseRange(key, 0, count - 1);
        return ids == null ? List.of() : new ArrayList<>(ids);
    }

    @Override
    public void dropIndexes(String personId) {
        redis.delete(List.of("trips:rider:" + personId, "trips:driver:" + personId));
    }

    @Override
    public int pruneExpired(java.time.Instant now) {
        Long n = redis.opsForZSet().removeRangeByScore(ALL, 0, now.minus(retention).toEpochMilli());
        return n == null ? 0 : n.intValue();
    }

    @Override
    public void delete(String id) {
        findById(id).ifPresent(t -> {
            redis.delete(tripKey(id));
            redis.opsForZSet().remove(ALL, id);
            redis.opsForZSet().remove("trips:rider:" + t.riderId(), id);
            if (t.driverId() != null) {
                redis.opsForZSet().remove("trips:driver:" + t.driverId(), id);
            }
            redis.opsForSet().remove(ACTIVE, id);
        });
    }

    static String json(Trip trip) {
        try {
            return JSON.writeValueAsString(trip);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialize trip " + trip.id(), e);
        }
    }

    static Trip read(String json) {
        try {
            return JSON.readValue(json, Trip.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Corrupt trip record: " + json, e);
        }
    }
}
