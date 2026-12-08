package com.rideshare.location.domain;

import com.rideshare.location.config.LocationProperties;
import com.rideshare.location.domain.DriverGeoRepository.TransitionResult;
import com.rideshare.proto.location.VehicleType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * Runs against a real Redis (GEO commands and Lua cannot be meaningfully mocked).
 * Uses database 15 of REDIS_HOST:REDIS_PORT (default localhost:6379) and is skipped if none is reachable.
 */
class DriverGeoRepositoryRedisTest {

    private LettuceConnectionFactory factory;
    private StringRedisTemplate redis;
    private DriverGeoRepository repo;
    private final MutableClock clock = new MutableClock(Instant.parse("2026-01-01T12:00:00Z"));

    @BeforeEach
    void setUp() {
        var cfg = new RedisStandaloneConfiguration(System.getenv().getOrDefault("REDIS_HOST", "localhost"),
                Integer.parseInt(System.getenv().getOrDefault("REDIS_PORT", "6379")));
        cfg.setDatabase(15);
        factory = new LettuceConnectionFactory(cfg);
        factory.afterPropertiesSet();
        redis = new StringRedisTemplate(factory);
        try {
            redis.getConnectionFactory().getConnection().ping();
        } catch (Exception e) {
            factory.destroy();
            assumeTrue(false, "Redis not reachable, skipping: " + e.getMessage());
        }
        redis.getConnectionFactory().getConnection().serverCommands().flushDb();
        repo = new DriverGeoRepository(redis, new LocationProperties(Duration.ofSeconds(60), 25, 50, 9090), clock);
    }

    @AfterEach
    void tearDown() {
        if (factory != null) factory.destroy();
    }

    private java.util.List<String> nearbyIds(VehicleType type) {
        return repo.findNearby(12.975, 77.606, 5, type, 10).stream().map(NearbyDriver::driverId).toList();
    }

    @Test
    void returnsNearestAvailableDriversFirstWithinRadius() {
        repo.updateLocation("far", VehicleType.CAB, 12.9950, 77.6300, 4.8);   // ~3.4 km
        repo.updateLocation("near", VehicleType.CAB, 12.9760, 77.6070, 4.2);  // ~150 m
        repo.updateLocation("bike", VehicleType.BIKE, 12.9755, 77.6065, 4.9);
        repo.updateLocation("outside", VehicleType.CAB, 13.10, 77.70, 5.0);   // ~17 km

        assertThat(nearbyIds(VehicleType.CAB)).containsExactly("near", "far");
        assertThat(nearbyIds(VehicleType.BIKE)).containsExactly("bike");
    }

    @Test
    void staleDriversAreFilteredAndEvicted() {
        repo.updateLocation("d1", VehicleType.CAB, 12.976, 77.607, null);
        clock.advance(Duration.ofSeconds(61));
        assertThat(nearbyIds(VehicleType.CAB)).isEmpty();
        assertThat(repo.evictStale()).isEqualTo(1);
        assertThat(redis.opsForZSet().size("drivers:geo:CAB")).isZero();
    }

    @Test
    void busyDriverIsNotReAddedByLocationPings() {
        repo.updateLocation("d1", VehicleType.CAB, 12.976, 77.607, null);
        assertThat(repo.assignTrip("d1", "t1")).isEqualTo(TransitionResult.APPLIED);
        repo.updateLocation("d1", VehicleType.CAB, 12.977, 77.608, null); // still driving to pickup
        assertThat(nearbyIds(VehicleType.CAB)).isEmpty();
    }

    @Test
    void endedBeforeMatchedLeavesDriverAvailable() {
        repo.updateLocation("d1", VehicleType.CAB, 12.976, 77.607, null);
        // Reordered delivery: trip.ended(t1) is processed before ride.matched(t1)
        assertThat(repo.releaseTrip("d1", "t1")).isEqualTo(TransitionResult.APPLIED);
        assertThat(repo.assignTrip("d1", "t1")).isEqualTo(TransitionResult.STALE);
        assertThat(nearbyIds(VehicleType.CAB)).containsExactly("d1");
    }

    @Test
    void lateEndOfOldTripDoesNotFreeDriverOnNewTrip() {
        repo.updateLocation("d1", VehicleType.CAB, 12.976, 77.607, null);
        repo.assignTrip("d1", "t1");
        repo.releaseTrip("d1", "t1");
        repo.assignTrip("d1", "t2");
        // Redelivered / late trip.ended for t1 must not free a driver who is now on t2
        assertThat(repo.releaseTrip("d1", "t1")).isEqualTo(TransitionResult.STALE);
        assertThat(nearbyIds(VehicleType.CAB)).isEmpty();
    }

    static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration d) {
            now = now.plus(d);
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    @Test
    void listsAllKnownDriversWithStatusAndStaleness() {
        repo.updateLocation("a", VehicleType.CAB, 12.976, 77.607, 4.5);
        repo.updateLocation("b", VehicleType.BIKE, 12.977, 77.608, null);
        repo.assignTrip("a", "t1");
        clock.advance(Duration.ofSeconds(61));
        repo.updateLocation("b", VehicleType.BIKE, 12.978, 77.609, null);

        var all = repo.findAll();
        assertThat(all).extracting(DriverView::driverId).containsExactly("a", "b");
        assertThat(all.get(0).status().name()).isEqualTo("BUSY");
        assertThat(all.get(0).currentTrip()).isEqualTo("t1");
        assertThat(all.get(0).stale()).isTrue();
        assertThat(all.get(1).stale()).isFalse();
        assertThat(all.get(1).latitude()).isEqualTo(12.978);
    }

    @Test
    void ratingsAverageInOnceAndOverrideTheAppValue() {
        repo.updateLocation("d1", VehicleType.AUTO, 12.975, 77.606, 4.0);
        assertThat(repo.addRating("d1", "t1", 5)).contains(4.5);      // (4.0 prior + 5) / 2
        assertThat(repo.addRating("d1", "t1", 5)).isEmpty();          // redelivered event: counted once
        assertThat(repo.addRating("d1", "t2", 3)).contains(4.0);      // (4 + 5 + 3) / 3
        assertThat(repo.addRating("ghost", "t3", 5)).isEmpty();

        repo.updateLocation("d1", VehicleType.AUTO, 12.975, 77.606, 4.9); // app still sends its own value
        assertThat(repo.find("d1").orElseThrow().rating()).isEqualTo(4.0);
    }

    @Test
    void suspendedPartnersCannotGoOnDutyAndAreNeverMatched() {
        @SuppressWarnings("unchecked")
        var kafka = (org.springframework.kafka.core.KafkaTemplate<String, String>) org.mockito.Mockito.mock(
                org.springframework.kafka.core.KafkaTemplate.class);
        org.mockito.Mockito.when(kafka.send(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString())).thenReturn(new java.util.concurrent.CompletableFuture<>());
        var service = new LocationService(repo, kafka, clock);
        service.setRegisteredDrivers(new RegisteredDrivers(true));
        repo.updateLocation("partner-1", VehicleType.CAB, 12.976, 77.607, 4.5);
        repo.updateLocation("partner-2", VehicleType.CAB, 12.9762, 77.6072, 4.5);

        service.suspend("partner-1");

        assertThat(repo.find("partner-1").orElseThrow().status()).isEqualTo(com.rideshare.common.events.DriverStatus.OFFLINE);
        assertThat(service.findNearby(12.975, 77.606, 5, VehicleType.CAB, 10)).extracting(NearbyDriver::driverId)
                .containsExactly("partner-2");
        org.assertj.core.api.Assertions.assertThatThrownBy(
                () -> service.setStatus("partner-1", com.rideshare.common.events.DriverStatus.AVAILABLE))
                .isInstanceOf(LocationService.SuspendedException.class);

        service.reinstate("partner-1");
        assertThat(service.setStatus("partner-1", com.rideshare.common.events.DriverStatus.AVAILABLE)).isTrue();
        assertThat(service.suspendedIds()).isEmpty();
    }

    @Test
    void ridersFollowTheirPartnerByTripOnlyWhileTheRideIsOnAndDeletedPartnersStayGone() {
        @SuppressWarnings("unchecked")
        var kafka = (org.springframework.kafka.core.KafkaTemplate<String, String>) org.mockito.Mockito.mock(
                org.springframework.kafka.core.KafkaTemplate.class);
        org.mockito.Mockito.when(kafka.send(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString())).thenReturn(new java.util.concurrent.CompletableFuture<>());
        var service = new LocationService(repo, kafka, clock);
        service.setRegisteredDrivers(new RegisteredDrivers(true));
        repo.updateLocation("partner-1", VehicleType.CAB, 12.976, 77.607, 4.5);
        assertThat(service.forTrip("trip-1")).isEmpty();

        service.assignTrip("partner-1", "trip-1");
        var during = service.forTrip("trip-1").orElseThrow();
        assertThat(during.latitude()).isEqualTo(12.976);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.deleteAccount("partner-1"))
                .isInstanceOf(LocationService.OnRideException.class);

        service.releaseTrip("partner-1", "trip-1");
        var after = service.forTrip("trip-1").orElseThrow();
        assertThat(after.latitude()).isZero();
        assertThat(after.longitude()).isZero();

        service.deleteAccount("partner-1");
        assertThat(repo.find("partner-1")).isEmpty();
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.updateLocation("partner-1", VehicleType.CAB,
                12.976, 77.607, 4.5, null, null)).isInstanceOf(LocationService.DeletedException.class);
        assertThat(repo.find("partner-1")).isEmpty();
    }
}
