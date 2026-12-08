package com.rideshare.trip.domain;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Instant;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/** Runs against database 14 of REDIS_HOST:REDIS_PORT; skipped if no Redis is reachable. */
class RedisTripRepositoryTest {

    private LettuceConnectionFactory factory;
    private RedisTripRepository repo;
    private StringRedisTemplate redis;

    @BeforeEach
    void setUp() {
        var cfg = new RedisStandaloneConfiguration(System.getenv().getOrDefault("REDIS_HOST", "localhost"),
                Integer.parseInt(System.getenv().getOrDefault("REDIS_PORT", "6379")));
        cfg.setDatabase(14);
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
        repo = new RedisTripRepository(redis);
    }

    @AfterEach
    void tearDown() {
        if (factory != null) factory.destroy();
    }

    @Test
    void roundTripsEveryField() {
        Trip trip = TripTest.requested();
        repo.save(trip);
        assertThat(repo.findById("t1")).contains(trip);
        assertThatThrownBy(() -> repo.save(trip)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void indexesFollowTheTrip() {
        repo.save(TripTest.requested());
        assertThat(repo.search(null, null, true, 10)).extracting(Trip::id).containsExactly("t1");

        repo.update("t1", t -> t.assign("d1", 3, Instant.now()));
        assertThat(repo.search(null, "d1", true, 10)).extracting(Trip::id).containsExactly("t1");
        assertThat(repo.search("r1", null, null, 10)).extracting(Trip::id).containsExactly("t1");

        repo.update("t1", t -> t.cancel("RIDER_CANCELLED", Instant.now()));
        assertThat(repo.search(null, null, true, 10)).isEmpty();
        assertThat(repo.search(null, null, false, 10)).extracting(Trip::id).containsExactly("t1");
    }

    @Test
    void concurrentUpdatesAreNeverLost() throws Exception {
        repo.save(TripTest.requested());
        // 8 threads race; exactly one assign can win, the rest see DRIVER_ASSIGNED and get an illegal transition.
        ExecutorService pool = Executors.newFixedThreadPool(8);
        CountDownLatch go = new CountDownLatch(1);
        AtomicInteger won = new AtomicInteger();
        for (int i = 0; i < 8; i++) {
            String driver = "d" + i;
            pool.submit(() -> {
                go.await();
                try {
                    repo.update("t1", t -> t.assign(driver, 3, Instant.now()));
                    won.incrementAndGet();
                } catch (IllegalTransitionException expected) {
                    // lost the race
                }
                return null;
            });
        }
        go.countDown();
        pool.shutdown();
        assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        assertThat(won.get()).isEqualTo(1);
        assertThat(repo.findById("t1").orElseThrow().version()).isEqualTo(1);
    }

    @Test
    void expiredTripsDropOutOfTheIndexesAndDeletedAccountsLoseTheirs() {
        repo.save(TripTest.requested());
        repo.update("t1", t -> t.cancel("RIDER_CANCELLED", Instant.now()));
        redis.delete(RedisTripRepository.tripKey("t1")); // as if the retention period had passed
        assertThat(repo.search("r1", null, null, 10)).isEmpty();
        assertThat(redis.opsForZSet().size("trips:rider:r1")).isZero();
        assertThat(repo.pruneExpired(Instant.now().plus(RedisTripRepository.DEFAULT_RETENTION).plusSeconds(60))).isEqualTo(1);

        repo.save(new Trip("t2", "r2", TripTest.requested().vehicleType(), TripTest.requested().pickup(),
                TripTest.requested().dropoff(), TripStatus.REQUESTED, null, PaymentMethod.CASH, "1111", null, null, null,
                null, null, Instant.now(), Instant.now(), 0));
        repo.update("t2", t -> t.forgetRider("deleted-1", Instant.now()));
        repo.dropIndexes("r2");
        assertThat(repo.search("r2", null, null, 10)).isEmpty();
        assertThat(repo.search("deleted-1", null, null, 10)).extracting(Trip::id).containsExactly("t2");
    }

    @Test
    void unknownTripIsEmpty() {
        assertThat(repo.findById("nope")).isEmpty();
        assertThat(repo.update("nope", t -> t)).isEmpty();
    }
}
