package com.rideshare.pricing.routing;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class RoutingTest {

    private HttpServer server;

    @AfterEach
    void stop() {
        if (server != null) server.stop(0);
    }

    private RoutingProperties startOsrm(String body, AtomicReference<String> seenPath) throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            seenPath.set(ex.getRequestURI().toString());
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        server.start();
        return new RoutingProperties("http://127.0.0.1:" + server.getAddress().getPort(),
                null, null, 1.5, 1.3, 22, null);
    }

    @Test
    void parsesOsrmRouteIntoLatLonPathWithTrafficAdjustedTime() throws Exception {
        var path = new AtomicReference<String>();
        var props = startOsrm("""
                {"code":"Ok","routes":[{"distance":4321.0,"duration":600.0,
                 "geometry":{"type":"LineString","coordinates":[[77.60,12.90],[77.61,12.92],[77.62,12.95]]}}]}
                """, path);
        Route r = new OsrmClient(RestClient.builder(), props).route(12.90, 77.60, 12.95, 77.62);

        assertThat(path.get()).startsWith("/route/v1/driving/77.600000,12.900000;77.620000,12.950000")
                .contains("overview=full").contains("geometries=geojson");
        assertThat(r.source()).isEqualTo("road");
        assertThat(r.distanceKm()).isEqualTo(4.32);
        assertThat(r.durationMinutes()).isEqualTo(15); // 10 min x 1.5 traffic
        assertThat(r.points()).hasSize(3);
        assertThat(r.points().get(1)).containsExactly(12.92, 77.61); // flipped to [lat, lon]
    }

    @Test
    void parsesTurnByTurnStepsAndSendsHeading() throws Exception {
        var path = new AtomicReference<String>();
        var props = startOsrm("""
                {"code":"Ok","routes":[{"distance":900.0,"duration":120.0,
                 "geometry":{"type":"LineString","coordinates":[[77.60,12.90],[77.61,12.90],[77.61,12.91]]},
                 "legs":[{"steps":[
                   {"distance":500,"name":"MG Road","maneuver":{"type":"depart","location":[77.60,12.90]}},
                   {"distance":400,"name":"Brigade Road","maneuver":{"type":"turn","modifier":"left","location":[77.61,12.90]}},
                   {"distance":0,"name":"","maneuver":{"type":"notification","location":[77.61,12.905]}},
                   {"distance":0,"name":"Brigade Road","maneuver":{"type":"arrive","location":[77.61,12.91]}}]}]}]}
                """, path);
        Route r = new OsrmClient(RestClient.builder(), props).route(12.90, 77.60, 12.91, 77.61, 90);

        assertThat(path.get()).contains("steps=true").contains("bearings=90,60;");
        assertThat(r.steps()).hasSize(3);
        assertThat(r.steps().get(1).maneuver()).isEqualTo("turn-left");
        assertThat(r.steps().get(1).instruction()).isEqualTo("Turn left onto Brigade Road");
        assertThat(r.steps().get(1).lat()).isEqualTo(12.90);
        assertThat(r.steps().get(2).maneuver()).isEqualTo("arrive");
    }

    @Test
    void maneuverNamesCoverRoundaboutsAndGoogle() {
        assertThat(Maneuvers.osrmInstruction("roundabout", "right", "Ring Road", 2))
                .contains("2nd exit");
        assertThat(Maneuvers.googleName("TURN_SLIGHT_LEFT")).isEqualTo("slight-left");
        assertThat(Maneuvers.googleName("UTURN_RIGHT")).isEqualTo("uturn");
    }

    @Test
    void noRouteIsAnError() throws Exception {
        var props = startOsrm("{\"code\":\"NoRoute\",\"routes\":[]}", new AtomicReference<>());
        assertThatThrownBy(() -> new OsrmClient(RestClient.builder(), props).route(12.9, 77.6, 12.95, 77.62))
                .isInstanceOf(OsrmClient.RoutingException.class);
    }

    @Test
    void fallsBackToEstimateWhenEngineAndCacheAreDown() {
        var props = new RoutingProperties(null, null, null, 0, 1.3, 22, null);
        OsrmClient osrm = mock(OsrmClient.class);
        when(osrm.route(12.90, 77.60, 12.95, 77.60, null)).thenThrow(new IllegalStateException("connection refused"));
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenThrow(new IllegalStateException("redis down"));

        Route r = new RouteService(osrm, redis, props).route(12.90, 77.60, 12.95, 77.60);

        assertThat(r.estimated()).isTrue();
        assertThat(r.distanceKm()).isEqualTo(7.23);       // 5.56 km straight x 1.3
        assertThat(r.durationMinutes()).isEqualTo(20);     // at 22 km/h
        assertThat(r.points()).hasSize(2);
    }

    @Test
    void rejectsInvalidCoordinates() {
        var service = new RouteService(mock(OsrmClient.class), mock(StringRedisTemplate.class),
                new RoutingProperties(null, null, null, 0, 0, 0, null));
        assertThatThrownBy(() -> service.route(123, 77.6, 12.9, 77.6)).isInstanceOf(IllegalArgumentException.class);
    }
}
