package com.rideshare.pricing.places;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PlacesTest {

    private static final String PHOTON = """
            {"features":[
             {"geometry":{"coordinates":[73.8740,18.5286]},"properties":{"name":"Pune Junction","osm_value":"station",
               "street":"Agarkar Nagar","district":"Pune Cantonment","city":"Pune","state":"Maharashtra","postcode":"411001","countrycode":"IN"}},
             {"geometry":{"coordinates":[73.8740,18.5286]},"properties":{"name":"Pune Junction","osm_value":"station",
               "street":"Agarkar Nagar","district":"Pune Cantonment","city":"Pune","state":"Maharashtra","postcode":"411001","countrycode":"IN"}},
             {"geometry":{"coordinates":[74.3,31.5]},"properties":{"name":"Lahore","countrycode":"PK"}},
             {"geometry":{"coordinates":[77.6101,12.9716]},"properties":{"housenumber":"12","street":"MG Road",
               "locality":"Ashok Nagar","city":"Bengaluru","state":"Karnataka","countrycode":"IN","osm_value":"house"}}
            ]}""";

    private HttpServer server;

    @AfterEach
    void stop() {
        if (server != null) server.stop(0);
    }

    private PlacesProperties start(AtomicReference<String> seen) throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            seen.set(URLDecoder.decode(ex.getRequestURI().toString(), StandardCharsets.UTF_8));
            byte[] b = PHOTON.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            ex.getResponseBody().write(b);
            ex.close();
        });
        server.start();
        return new PlacesProperties("http://127.0.0.1:" + server.getAddress().getPort(), null, null, null, null, null);
    }

    @Test
    void searchKeepsIndiaOnlyDropsDuplicatesAndFormatsAddresses() throws Exception {
        var seen = new AtomicReference<String>();
        var client = new PhotonClient(RestClient.builder(), start(seen));

        List<Place> found = client.search("pune junction", 18.52, 73.85, 5);

        assertThat(seen.get()).startsWith("/api/").contains("q=pune junction").contains("bbox=68.1,6.5,97.5,37.1")
                .contains("lat=18.520000").contains("lang=en");
        assertThat(found).hasSize(2);
        assertThat(found.get(0).name()).isEqualTo("Pune Junction");
        assertThat(found.get(0).address()).isEqualTo("Agarkar Nagar, Pune Cantonment, Pune, Maharashtra, 411001");
        assertThat(found.get(0).lat()).isEqualTo(18.5286);
        assertThat(found.get(0).kind()).isEqualTo("station");
        assertThat(found.get(1).name()).isEqualTo("12, MG Road");
        assertThat(found.get(1).address()).isEqualTo("Ashok Nagar, Bengaluru, Karnataka");
    }

    @Test
    void reverseKeepsTheExactPinPosition() throws Exception {
        var client = new PhotonClient(RestClient.builder(), start(new AtomicReference<>()));
        Place p = client.reverse(18.52871, 73.87412);
        assertThat(p.name()).isEqualTo("Pune Junction");
        assertThat(p.lat()).isEqualTo(18.52871);
        assertThat(p.lon()).isEqualTo(73.87412);
    }

    private PlaceService offlineService() {
        PhotonClient photon = mock(PhotonClient.class);
        when(photon.search(anyString(), any(), any(), anyInt())).thenThrow(new IllegalStateException("unreachable"));
        when(photon.reverse(anyDouble(), anyDouble())).thenThrow(new IllegalStateException("unreachable"));
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenThrow(new IllegalStateException("redis down"));
        return new PlaceService(photon, redis, new PlacesProperties(null, null, null, null, null, null));
    }

    @Test
    void offlineSearchFindsIndianCities() {
        List<Place> found = offlineService().search("hyd", null, null, 5);
        assertThat(found).extracting(Place::name).containsExactly("Hyderabad");
        assertThat(found.get(0).source()).isEqualTo("offline");
        assertThat(offlineService().search("Kol", 22.5, 88.3, 5).get(0).name()).isEqualTo("Kolkata");
    }

    @Test
    void offlineReverseNamesTheNearestCityAndOutsideIndia() {
        assertThat(offlineService().reverse(19.10, 72.90).name()).isEqualTo("Near Mumbai");
        assertThat(offlineService().reverse(51.5, -0.12).name()).isEqualTo("Outside India");
    }

    @Test
    void rejectsTooShortQueries() {
        assertThatThrownBy(() -> offlineService().search(" a ", null, null, 5)).isInstanceOf(IllegalArgumentException.class);
    }
}
