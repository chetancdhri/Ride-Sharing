package com.rideshare.matching.client;

import com.rideshare.matching.config.MatchingProperties;
import com.rideshare.matching.domain.Candidate;
import com.rideshare.proto.location.LocationServiceGrpc;
import com.rideshare.proto.location.NearbyDriver;
import com.rideshare.proto.location.NearbyDriversRequest;
import com.rideshare.proto.location.NearbyDriversResponse;
import com.rideshare.proto.location.VehicleType;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.grpc.ManagedChannel;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.inprocess.InProcessChannelBuilder;
import io.grpc.inprocess.InProcessServerBuilder;
import io.grpc.stub.StreamObserver;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.autoconfigure.data.redis.RedisAutoConfiguration;
import org.springframework.boot.autoconfigure.kafka.KafkaAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Exercises the real Resilience4j config from application.yml against an in-process gRPC server
 * whose behaviour each test scripts.
 */
@SpringBootTest(classes = LocationClientResilienceTest.TestApp.class)
class LocationClientResilienceTest {

    static final AtomicInteger calls = new AtomicInteger();
    static final AtomicReference<Status> failWith = new AtomicReference<>();
    static Server server;

    @SpringBootConfiguration
    @EnableAutoConfiguration(exclude = {KafkaAutoConfiguration.class, RedisAutoConfiguration.class})
    @Import(LocationClient.class)
    static class TestApp {
        @Bean
        MatchingProperties matchingProperties() {
            return new MatchingProperties(List.of(2.0), 10, Duration.ofSeconds(60), 1.0, 25, "unused",
                    Duration.ofMillis(500), Duration.ofSeconds(20), 3);
        }

        @Bean(destroyMethod = "shutdownNow")
        ManagedChannel channel() throws Exception {
            String name = InProcessServerBuilder.generateName();
            server = InProcessServerBuilder.forName(name).directExecutor()
                    .addService(new LocationServiceGrpc.LocationServiceImplBase() {
                        @Override
                        public void findNearbyDrivers(NearbyDriversRequest req, StreamObserver<NearbyDriversResponse> out) {
                            calls.incrementAndGet();
                            Status s = failWith.get();
                            if (s != null) {
                                out.onError(s.asRuntimeException());
                                return;
                            }
                            out.onNext(NearbyDriversResponse.newBuilder().addDrivers(NearbyDriver.newBuilder()
                                    .setDriverId("d1").setDistanceKm(0.4).setRating(4.9)).build());
                            out.onCompleted();
                        }
                    }).build().start();
            return InProcessChannelBuilder.forName(name).directExecutor().build();
        }

        @Bean
        LocationServiceGrpc.LocationServiceBlockingStub stub(ManagedChannel channel) {
            return LocationServiceGrpc.newBlockingStub(channel);
        }
    }

    @Autowired
    LocationClient client;
    @Autowired
    CircuitBreakerRegistry registry;

    @BeforeEach
    void reset() {
        calls.set(0);
        failWith.set(null);
        registry.circuitBreaker("location").reset();
    }

    @AfterAll
    static void stop() {
        if (server != null) server.shutdownNow();
    }

    private List<Candidate> call() {
        return client.findNearby(12.97, 77.59, 2, VehicleType.CAB, 10);
    }

    @Test
    void happyPathReturnsCandidates() {
        assertThat(call()).extracting(Candidate::driverId).containsExactly("d1");
        assertThat(calls).hasValue(1);
    }

    @Test
    void transientFailureIsRetriedThenSurfacedAsUnavailable() {
        failWith.set(Status.UNAVAILABLE);
        assertThatThrownBy(this::call).isInstanceOf(LocationUnavailableException.class);
        assertThat(calls).hasValue(3); // max-attempts: 3
    }

    @Test
    void invalidArgumentIsNotRetriedAndDoesNotCountAsOutage() {
        failWith.set(Status.INVALID_ARGUMENT.withDescription("bad radius"));
        assertThatThrownBy(this::call).isInstanceOf(StatusRuntimeException.class)
                .hasMessageContaining("INVALID_ARGUMENT");
        assertThat(calls).hasValue(1);
        assertThat(registry.circuitBreaker("location").getMetrics().getNumberOfFailedCalls()).isZero();
    }

    @Test
    void breakerOpensAndThenFailsFastWithoutCallingTheServer() {
        failWith.set(Status.UNAVAILABLE);
        // 4 calls x 3 attempts = 12 recorded failures >= minimum-number-of-calls (10) at 100% failure rate
        for (int i = 0; i < 4; i++) {
            assertThatThrownBy(this::call).isInstanceOf(LocationUnavailableException.class);
        }
        CircuitBreaker cb = registry.circuitBreaker("location");
        assertThat(cb.getState()).isEqualTo(CircuitBreaker.State.OPEN);

        int before = calls.get();
        failWith.set(null); // server recovered, but the breaker is still open
        assertThatThrownBy(this::call).isInstanceOf(LocationUnavailableException.class);
        assertThat(calls.get()).isEqualTo(before);
    }
}
