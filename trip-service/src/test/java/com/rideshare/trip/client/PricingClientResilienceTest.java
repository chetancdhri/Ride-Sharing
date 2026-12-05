package com.rideshare.trip.client;

import com.rideshare.proto.location.VehicleType;
import com.rideshare.trip.config.PricingClientConfig;
import com.rideshare.trip.domain.FareQuote;
import com.rideshare.trip.domain.GeoPoint;
import com.sun.net.httpserver.HttpServer;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.autoconfigure.kafka.KafkaAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.client.HttpClientErrorException;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Real RestClient + real Resilience4j config, against a scripted local HTTP server. */
@SpringBootTest(classes = PricingClientResilienceTest.TestApp.class)
class PricingClientResilienceTest {

    static final AtomicInteger hits = new AtomicInteger();
    static volatile int statusToReturn = 200;
    static volatile long delayMs = 0;
    static HttpServer server;

    static {
        try {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        server.createContext("/api/v1/pricing/quote", ex -> {
            hits.incrementAndGet();
            try {
                Thread.sleep(delayMs);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            byte[] body = (statusToReturn == 200
                    ? "{\"quoteId\":\"q1\",\"totalFare\":184,\"currency\":\"INR\",\"surgeMultiplier\":1.6,"
                      + "\"distanceKm\":7.2,\"durationMinutes\":16}"
                    : "{}").getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(statusToReturn, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        server.start();
    }

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        r.add("clients.pricing.base-url", () -> "http://127.0.0.1:" + server.getAddress().getPort());
    }

    @SpringBootConfiguration
    @EnableAutoConfiguration(exclude = KafkaAutoConfiguration.class)
    @Import({PricingClient.class, FallbackFareEstimator.class, PricingClientConfig.class})
    static class TestApp {
    }

    @Autowired
    PricingClient client;
    @Autowired
    CircuitBreakerRegistry registry;

    private final GeoPoint a = new GeoPoint(12.97, 77.59);
    private final GeoPoint b = new GeoPoint(13.03, 77.62);

    @BeforeEach
    void reset() {
        hits.set(0);
        statusToReturn = 200;
        delayMs = 0;
        registry.circuitBreaker("pricing").reset();
    }

    @AfterAll
    static void stop() {
        server.stop(0);
    }

    @Test
    void usesLiveQuoteIncludingSurge() {
        FareQuote q = client.quote(VehicleType.AUTO, a, b);
        assertThat(q.estimated()).isFalse();
        assertThat(q.surgeMultiplier()).isEqualTo(1.6);
        assertThat(q.totalFare()).isEqualByComparingTo("184");
    }

    @Test
    void serverErrorIsRetriedOnceThenFallsBackToEstimate() {
        statusToReturn = 503;
        FareQuote q = client.quote(VehicleType.AUTO, a, b);
        assertThat(q.estimated()).isTrue();
        assertThat(q.surgeMultiplier()).isEqualTo(1.0);
        assertThat(hits).hasValue(2);
    }

    @Test
    void readTimeoutFallsBack() {
        delayMs = 1_500; // read-timeout is 800ms
        FareQuote q = client.quote(VehicleType.AUTO, a, b);
        assertThat(q.estimated()).isTrue();
    }

    @Test
    void clientErrorPropagatesWithoutRetryOrBreakerImpact() {
        statusToReturn = 400;
        assertThatThrownBy(() -> client.quote(VehicleType.AUTO, a, b)).isInstanceOf(HttpClientErrorException.class);
        assertThat(hits).hasValue(1);
        assertThat(registry.circuitBreaker("pricing").getMetrics().getNumberOfFailedCalls()).isZero();
    }

    @Test
    void breakerOpensThenServesFallbackWithoutTouchingPricing() {
        statusToReturn = 500;
        for (int i = 0; i < 3; i++) { // 3 calls x 2 attempts = 6 failures >= minimum-number-of-calls (5)
            client.quote(VehicleType.AUTO, a, b);
        }
        assertThat(registry.circuitBreaker("pricing").getState()).isEqualTo(CircuitBreaker.State.OPEN);

        int before = hits.get();
        statusToReturn = 200;
        FareQuote q = client.quote(VehicleType.AUTO, a, b);
        assertThat(q.estimated()).isTrue();
        assertThat(hits.get()).isEqualTo(before);
    }
}
