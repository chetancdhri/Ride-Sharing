package com.rideshare.location.domain;

import com.rideshare.common.events.DriverStatus;
import com.rideshare.location.config.LocationProperties;
import com.rideshare.proto.location.VehicleType;
import org.springframework.data.geo.Distance;
import org.springframework.data.geo.GeoResult;
import org.springframework.data.geo.GeoResults;
import org.springframework.data.geo.Metrics;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.connection.RedisGeoCommands.GeoLocation;
import org.springframework.data.redis.connection.RedisGeoCommands.GeoSearchCommandArgs;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.domain.geo.GeoReference;
import org.springframework.stereotype.Repository;

import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Redis layout:
 * <pre>
 *   drivers:geo:{TYPE}       GEO set (sorted set of geohash scores) of AVAILABLE drivers only, per vehicle type
 *   drivers:heartbeat        ZSET driverId -> last ping epoch millis (drives stale eviction)
 *   driver:{id}              HASH status, vehicleType, lat, lon, rating, ratingSum, ratingCount, name,
 *                            vehicleNumber, lastSeen, currentTrip
 *   trip-ended:{tripId}      tombstone (TTL) so a late ride.matched for a finished trip is ignored
 *   trip-rated:{tripId}      marker (TTL) so a redelivered rating is counted once
 * </pre>
 * Only AVAILABLE drivers live in the GEO set, so a GEOSEARCH never has to wade through busy drivers.
 * The hash is the source of truth: searches re-check status, so a GEO entry that briefly survives a
 * race with a status change can never surface a busy driver.
 */
@Repository
public class DriverGeoRepository {

    static final String HEARTBEAT_KEY = "drivers:heartbeat";
    static final String ALL_DRIVERS_KEY = "drivers:all";
    /** Partners an admin has suspended: they cannot go on duty or be matched until reinstated. */
    static final String SUSPENDED_KEY = "drivers:suspended";
    private static final long TOMBSTONE_TTL_SECONDS = 6 * 3600;

    /**
     * ride.matched and trip.ended are different topics, so Kafka does not order them relative to each
     * other: after consumer lag or a rebalance, "ended" can be processed before "matched" for the same
     * trip. Both transitions are therefore guarded by trip identity and executed atomically in Redis.
     * KEYS: driver hash, trip tombstone, then one geo key per vehicle type. ARGV: driverId, tripId.
     * Returns 1 = applied, 0 = stale event ignored, -1 = unknown driver.
     */
    private static final DefaultRedisScript<Long> ASSIGN_TRIP = new DefaultRedisScript<>("""
            if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
            if redis.call('HEXISTS', KEYS[1], 'vehicleType') == 0 then return -1 end
            redis.call('HSET', KEYS[1], 'status', 'BUSY', 'currentTrip', ARGV[2])
            for i = 3, #KEYS do redis.call('ZREM', KEYS[i], ARGV[1]) end
            return 1
            """, Long.class);

    /** Same KEYS/ARGV plus ARGV[3] = tombstone TTL seconds. */
    private static final DefaultRedisScript<Long> RELEASE_TRIP = new DefaultRedisScript<>("""
            redis.call('SET', KEYS[2], '1', 'EX', ARGV[3])
            local f = redis.call('HMGET', KEYS[1], 'vehicleType', 'lat', 'lon', 'currentTrip', 'status')
            if not f[1] then return -1 end
            if f[4] and f[4] ~= ARGV[2] then return 0 end
            if f[5] == 'OFFLINE' then return 0 end
            redis.call('HDEL', KEYS[1], 'currentTrip')
            redis.call('HSET', KEYS[1], 'status', 'AVAILABLE')
            if f[2] then
              local wanted = 'drivers:geo:' .. f[1]
              for i = 3, #KEYS do
                if KEYS[i] == wanted then redis.call('GEOADD', KEYS[i], f[3], f[2], ARGV[1]) end
              end
            end
            return 1
            """, Long.class);

    /**
     * Folds one rider rating into the driver's average. The driver's starting rating counts as one prior
     * vote, so a new driver's first 1-star review doesn't sink them to 1.0.
     * KEYS: driver hash, rated marker. ARGV: stars, marker TTL seconds.
     * Returns the new average x100, -1 for an unknown driver, -2 for a rating already counted.
     */
    private static final DefaultRedisScript<Long> ADD_RATING = new DefaultRedisScript<>("""
            if redis.call('EXISTS', KEYS[1]) == 0 then return -1 end
            if not redis.call('SET', KEYS[2], '1', 'NX', 'EX', ARGV[2]) then return -2 end
            local count = tonumber(redis.call('HGET', KEYS[1], 'ratingCount') or '0')
            local sum = tonumber(redis.call('HGET', KEYS[1], 'ratingSum') or '0')
            if count == 0 then
              sum = tonumber(redis.call('HGET', KEYS[1], 'rating') or '5')
              count = 1
            end
            count = count + 1
            sum = sum + tonumber(ARGV[1])
            local avg100 = math.floor(sum * 100 / count + 0.5)
            redis.call('HSET', KEYS[1], 'ratingCount', count, 'ratingSum', sum, 'rating', string.format('%.2f', avg100 / 100))
            return avg100
            """, Long.class);

    private final StringRedisTemplate redis;
    private final LocationProperties props;
    private final Clock clock;

    public DriverGeoRepository(StringRedisTemplate redis, LocationProperties props, Clock clock) {
        this.redis = redis;
        this.props = props;
        this.clock = clock;
    }

    static String geoKey(VehicleType type) {
        return "drivers:geo:" + type.name();
    }

    static String driverKey(String driverId) {
        return "driver:" + driverId;
    }

    /**
     * Records a location ping. Returns the driver's effective status (new drivers start AVAILABLE).
     */
    public DriverStatus updateLocation(String driverId, VehicleType type, double lat, double lon, Double rating) {
        return updateLocation(driverId, type, lat, lon, rating, null, null);
    }

    /** Location ping; the driver app may also send its profile (name, registration number). */
    public DriverStatus updateLocation(String driverId, VehicleType type, double lat, double lon, Double rating,
                                       String name, String vehicleNumber) {
        long now = clock.millis();
        String key = driverKey(driverId);
        Map<String, String> fields = new java.util.HashMap<>(Map.of(
                "vehicleType", type.name(),
                "lat", Double.toString(lat),
                "lon", Double.toString(lon),
                "lastSeen", Long.toString(now)));
        // The app may send a starting rating; once riders have rated the driver, their average wins.
        if (rating != null && !Boolean.TRUE.equals(redis.opsForHash().hasKey(key, "ratingCount"))) {
            fields.put("rating", Double.toString(rating));
        }
        if (name != null && !name.isBlank()) {
            fields.put("name", name.trim());
        }
        if (vehicleNumber != null && !vehicleNumber.isBlank()) {
            fields.put("vehicleNumber", vehicleNumber.trim().toUpperCase());
        }
        redis.opsForHash().putIfAbsent(key, "status", DriverStatus.AVAILABLE.name());
        redis.opsForHash().putIfAbsent(key, "rating", "5.0");
        redis.opsForHash().putAll(key, fields);
        redis.opsForZSet().add(HEARTBEAT_KEY, driverId, now);
        redis.opsForSet().add(ALL_DRIVERS_KEY, driverId);

        DriverStatus status = currentStatus(driverId).orElse(DriverStatus.AVAILABLE);
        if (status == DriverStatus.AVAILABLE) {
            redis.opsForGeo().add(geoKey(type), new Point(lon, lat), driverId);
            // A driver who switched vehicle type must not linger in the other index.
            for (VehicleType other : indexedTypes()) {
                if (other != type) {
                    redis.opsForZSet().remove(geoKey(other), driverId);
                }
            }
        }
        return status;
    }

    public Optional<DriverStatus> currentStatus(String driverId) {
        Object raw = redis.opsForHash().get(driverKey(driverId), "status");
        return Optional.ofNullable(raw).map(Object::toString).map(DriverStatus::valueOf);
    }

    /** Last known position of a driver. */
    public record DriverSnapshot(VehicleType vehicleType, double latitude, double longitude) {
    }

    /**
     * Changes status and keeps the GEO index consistent with it.
     * Returns the driver's last known position, or empty for unknown drivers.
     */
    public Optional<DriverSnapshot> setStatus(String driverId, DriverStatus status) {
        String key = driverKey(driverId);
        List<Object> f = redis.opsForHash().multiGet(key, List.of("vehicleType", "lat", "lon"));
        if (f.get(0) == null || f.get(1) == null) {
            return Optional.empty();
        }
        redis.opsForHash().put(key, "status", status.name());
        VehicleType type = VehicleType.valueOf(f.get(0).toString());
        double lat = Double.parseDouble(f.get(1).toString());
        double lon = Double.parseDouble(f.get(2).toString());
        if (status == DriverStatus.AVAILABLE) {
            redis.opsForGeo().add(geoKey(type), new Point(lon, lat), driverId);
        } else {
            redis.opsForZSet().remove(geoKey(type), driverId);
        }
        return Optional.of(new DriverSnapshot(type, lat, lon));
    }

    /** Full driver record, for dashboards and the rider's "where is my driver" view. */
    public Optional<DriverView> find(String driverId) {
        java.util.Map<Object, Object> h = redis.opsForHash().entries(driverKey(driverId));
        if (h.isEmpty() || h.get("lat") == null) {
            return Optional.empty();
        }
        long lastSeen = Long.parseLong(h.getOrDefault("lastSeen", "0").toString());
        boolean stale = lastSeen < clock.millis() - props.heartbeatTtl().toMillis();
        return Optional.of(new DriverView(driverId,
                VehicleType.valueOf(h.get("vehicleType").toString()),
                DriverStatus.valueOf(h.getOrDefault("status", "AVAILABLE").toString()),
                Double.parseDouble(h.get("lat").toString()), Double.parseDouble(h.get("lon").toString()),
                Double.parseDouble(h.getOrDefault("rating", "5.0").toString()),
                java.time.Instant.ofEpochMilli(lastSeen), (String) h.get("currentTrip"), stale,
                (String) h.get("name"), (String) h.get("vehicleNumber")));
    }

    /** Every known driver. Fine at demo scale; a real fleet would page through this or use a read model. */
    public List<DriverView> findAll() {
        Set<String> ids = redis.opsForSet().members(ALL_DRIVERS_KEY);
        if (ids == null) {
            return List.of();
        }
        return ids.stream().sorted().map(this::find).flatMap(Optional::stream).toList();
    }

    public enum TransitionResult { APPLIED, STALE, UNKNOWN_DRIVER }

    /** Adds a rider's rating; returns the new average, or empty if the driver is unknown or it was a duplicate. */
    public Optional<Double> addRating(String driverId, String tripId, int stars) {
        if (stars < 1 || stars > 5) {
            throw new IllegalArgumentException("stars must be 1-5, got " + stars);
        }
        Long avg100 = redis.execute(ADD_RATING, List.of(driverKey(driverId), "trip-rated:" + tripId),
                Integer.toString(stars), Long.toString(30L * 24 * 3600));
        return avg100 == null || avg100 < 0 ? Optional.empty() : Optional.of(avg100 / 100.0);
    }

    /** Marks the driver BUSY on this trip, unless the trip has already ended (late/reordered event). */
    public TransitionResult assignTrip(String driverId, String tripId) {
        return toResult(redis.execute(ASSIGN_TRIP, tripKeys(driverId, tripId), driverId, tripId));
    }

    /** Frees the driver, but only if they are still on this trip (not already on a newer one). */
    public TransitionResult releaseTrip(String driverId, String tripId) {
        return toResult(redis.execute(RELEASE_TRIP, tripKeys(driverId, tripId), driverId, tripId,
                Long.toString(TOMBSTONE_TTL_SECONDS)));
    }

    public Optional<DriverSnapshot> snapshot(String driverId) {
        List<Object> f = redis.opsForHash().multiGet(driverKey(driverId), List.of("vehicleType", "lat", "lon"));
        if (f.get(0) == null || f.get(1) == null) {
            return Optional.empty();
        }
        return Optional.of(new DriverSnapshot(VehicleType.valueOf(f.get(0).toString()),
                Double.parseDouble(f.get(1).toString()), Double.parseDouble(f.get(2).toString())));
    }

    private static List<String> tripKeys(String driverId, String tripId) {
        List<String> keys = new ArrayList<>(List.of(driverKey(driverId), "trip-ended:" + tripId));
        indexedTypes().forEach(t -> keys.add(geoKey(t)));
        return keys;
    }

    private static TransitionResult toResult(Long code) {
        if (code == null || code < 0) return TransitionResult.UNKNOWN_DRIVER;
        return code == 1 ? TransitionResult.APPLIED : TransitionResult.STALE;
    }

    public List<NearbyDriver> findNearby(double lat, double lon, double radiusKm, VehicleType type, int limit) {
        double radius = Math.min(radiusKm, props.maxRadiusKm());
        int max = Math.min(limit, props.maxResults());
        // Over-fetch: a few candidates may be filtered out as stale below.
        GeoSearchCommandArgs args = GeoSearchCommandArgs.newGeoSearchArgs()
                .includeDistance().includeCoordinates().sortAscending().limit(max * 2L);
        GeoResults<GeoLocation<String>> results = redis.opsForGeo().search(
                geoKey(type), GeoReference.fromCoordinate(lon, lat), new Distance(radius, Metrics.KILOMETERS), args);
        if (results == null) {
            return List.of();
        }
        long freshAfter = clock.millis() - props.heartbeatTtl().toMillis();
        List<NearbyDriver> drivers = new ArrayList<>();
        for (GeoResult<GeoLocation<String>> r : results) {
            String id = r.getContent().getName();
            List<Object> f = redis.opsForHash().multiGet(driverKey(id), List.of("status", "rating", "lastSeen"));
            if (f.get(0) == null || !DriverStatus.AVAILABLE.name().equals(f.get(0))) {
                continue;
            }
            if (f.get(2) == null || Long.parseLong(f.get(2).toString()) < freshAfter) {
                continue;
            }
            double rating = f.get(1) == null ? 5.0 : Double.parseDouble(f.get(1).toString());
            Point p = r.getContent().getPoint();
            drivers.add(new NearbyDriver(id, p.getY(), p.getX(), r.getDistance().getValue(), rating, type));
            if (drivers.size() == max) {
                break;
            }
        }
        return drivers;
    }

    /** Removes drivers whose app stopped pinging from every GEO index. Returns how many were evicted. */
    public int evictStale() {
        long cutoff = clock.millis() - props.heartbeatTtl().toMillis();
        Set<String> stale = redis.opsForZSet().rangeByScore(HEARTBEAT_KEY, 0, cutoff);
        if (stale == null || stale.isEmpty()) {
            return 0;
        }
        for (String id : stale) {
            for (VehicleType type : indexedTypes()) {
                redis.opsForZSet().remove(geoKey(type), id);
            }
        }
        redis.opsForZSet().remove(HEARTBEAT_KEY, stale.toArray());
        return stale.size();
    }

    public void suspend(String driverId) {
        redis.opsForSet().add(SUSPENDED_KEY, driverId);
    }

    public void reinstate(String driverId) {
        redis.opsForSet().remove(SUSPENDED_KEY, driverId);
    }

    public Set<String> suspendedIds() {
        Set<String> ids = redis.opsForSet().members(SUSPENDED_KEY);
        return ids == null ? Set.of() : ids;
    }

    /** Which partner a trip went to, so its rider can follow them without learning their id (a day). */
    public void rememberTripDriver(String tripId, String driverId) {
        redis.opsForValue().set("trip-driver:" + tripId, driverId, java.time.Duration.ofDays(1));
    }

    public Optional<String> driverForTrip(String tripId) {
        return Optional.ofNullable(redis.opsForValue().get("trip-driver:" + tripId));
    }

    /** For two minutes after deletion, pings from an app still open are refused instead of re-creating the profile. */
    public void markDeleted(String driverId) {
        redis.opsForValue().set("drivers:deleted:" + driverId, "1", java.time.Duration.ofMinutes(2));
    }

    public boolean recentlyDeleted(String driverId) {
        return Boolean.TRUE.equals(redis.hasKey("drivers:deleted:" + driverId));
    }

    /** Removes a driver completely: profile, heartbeat and every geo index. */
    public void remove(String driverId) {
        for (VehicleType type : indexedTypes()) {
            redis.opsForZSet().remove(geoKey(type), driverId);
        }
        redis.opsForZSet().remove(HEARTBEAT_KEY, driverId);
        redis.opsForSet().remove(ALL_DRIVERS_KEY, driverId);
        redis.delete(driverKey(driverId));
    }

    /** Ids of every driver ever registered with a location (includes offline ones). */
    public Set<String> allIds() {
        Set<String> ids = redis.opsForSet().members(ALL_DRIVERS_KEY);
        return ids == null ? Set.of() : ids;
    }

    /** Every real vehicle type (protobuf adds UNSPECIFIED and UNRECOGNIZED, which are never indexed). */
    public static List<VehicleType> indexedTypes() {
        return java.util.Arrays.stream(VehicleType.values())
                .filter(t -> t != VehicleType.VEHICLE_TYPE_UNSPECIFIED && t != VehicleType.UNRECOGNIZED)
                .toList();
    }
}
