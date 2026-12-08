package com.rideshare.pricing.google;

import com.rideshare.pricing.places.Place;
import com.rideshare.pricing.places.PlaceService;
import com.rideshare.pricing.places.PlacesProperties;
import com.rideshare.pricing.places.PhotonClient;
import com.rideshare.pricing.routing.OsrmClient;
import com.rideshare.pricing.routing.Route;
import com.rideshare.pricing.routing.RouteService;
import com.rideshare.pricing.routing.RoutingProperties;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The Google clients against a local stand-in for Google's APIs (no key or network needed). */
class GoogleMapsTest {

    private HttpServer server;
    /** path -> last request (method, headers, body, query) */
    private final Map<String, String> seen = new ConcurrentHashMap<>();

    @AfterEach
    void stop() {
        if (server != null) server.stop(0);
    }

    private GoogleMapsProperties fakeGoogle(Map<String, String> responses, String key) throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            String path = ex.getRequestURI().getPath();
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            seen.put(path, ex.getRequestMethod() + " key=" + ex.getRequestHeaders().getFirst("X-Goog-Api-Key")
                    + " mask=" + ex.getRequestHeaders().getFirst("X-Goog-FieldMask")
                    + " query=" + ex.getRequestURI().getRawQuery() + " body=" + body);
            String answer = responses.entrySet().stream().filter(e -> path.startsWith(e.getKey()))
                    .map(Map.Entry::getValue).findFirst().orElse(null);
            byte[] bytes = (answer == null ? "{}" : answer).getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(answer == null ? 500 : 200, bytes.length);
            ex.getResponseBody().write(bytes);
            ex.close();
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort();
        return new GoogleMapsProperties(key, url, url, url, null, null, null, null);
    }

    @Test
    void decodesGooglePolyline() {
        // Google's documented example.
        List<double[]> pts = Polyline.decode("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
        assertThat(pts).hasSize(3);
        assertThat(pts.get(0)).containsExactly(38.5, -120.2);
        assertThat(pts.get(1)).containsExactly(40.7, -120.95);
        assertThat(pts.get(2)).containsExactly(43.252, -126.453);
    }

    @Test
    void routeStepsAndHeadingGoToAndFromGoogle() throws Exception {
        var props = fakeGoogle(Map.of("/directions/v2:computeRoutes", """
                {"routes":[{"distanceMeters":900,"duration":"120s","polyline":{"encodedPolyline":"_p~iF~ps|U_ulLnnqC_mqNvxq`@"},
                  "legs":[{"steps":[
                    {"distanceMeters":500,"startLocation":{"latLng":{"latitude":38.5,"longitude":-120.2}},
                     "navigationInstruction":{"maneuver":"DEPART","instructions":"Head north on MG Rd"}},
                    {"distanceMeters":400,"startLocation":{"latLng":{"latitude":40.7,"longitude":-120.95}},
                     "navigationInstruction":{"maneuver":"TURN_SLIGHT_LEFT","instructions":"Slight left onto\\nBrigade Rd"}}]}]}]}
                """), "test-key");
        Route r = new GoogleRoutesClient(RestClient.builder(), props).route(38.5, -120.2, 43.252, -126.453, 45);

        assertThat(r.steps()).extracting(Route.Step::maneuver).containsExactly("depart", "slight-left", "arrive");
        assertThat(r.steps().get(1).instruction()).isEqualTo("Slight left onto Brigade Rd");
        assertThat(r.steps().get(2).lat()).isEqualTo(43.252);
        assertThat(seen.get("/directions/v2:computeRoutes")).contains("\"heading\":45")
                .contains("routes.legs.steps.navigationInstruction");
    }

    @Test
    void routesUseTrafficAwareGoogleRouteWithKeyInHeader() throws Exception {
        var props = fakeGoogle(Map.of("/directions/v2:computeRoutes", """
                {"routes":[{"distanceMeters":5432,"duration":"901s","polyline":{"encodedPolyline":"_p~iF~ps|U_ulLnnqC_mqNvxq`@"}}]}
                """), "test-key");
        Route r = new GoogleRoutesClient(RestClient.builder(), props).route(12.97, 77.60, 12.93, 77.62);

        assertThat(r.source()).isEqualTo("road");
        assertThat(r.distanceKm()).isEqualTo(5.43);
        assertThat(r.durationMinutes()).isEqualTo(16); // 901 s, traffic already included
        assertThat(r.points()).hasSize(3);
        String req = seen.get("/directions/v2:computeRoutes");
        assertThat(req).startsWith("POST key=test-key")
                .contains("mask=routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline")
                .contains("TRAFFIC_AWARE").contains("\"regionCode\":\"IN\"").doesNotContain("query=key");
    }

    @Test
    void routeServicePrefersGoogleAndFallsBackToOsrmThenEstimate() throws Exception {
        @SuppressWarnings("unchecked") ValueOperations<String, String> ops = mock(ValueOperations.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenReturn(ops);
        when(ops.get(anyString())).thenReturn(null);
        var routing = new RoutingProperties("http://127.0.0.1:9", null, null, 1.6, 1.3, 22, null); // OSRM down

        var up = fakeGoogle(Map.of("/directions/v2:computeRoutes", """
                {"routes":[{"distanceMeters":2000,"duration":"300s","polyline":{"encodedPolyline":"_p~iF~ps|U_ulLnnqC"}}]}
                """), "k");
        var service = new RouteService(new OsrmClient(RestClient.builder(), routing),
                new GoogleRoutesClient(RestClient.builder(), up), up, redis, routing);
        assertThat(service.route(12.97, 77.60, 12.93, 77.62).distanceKm()).isEqualTo(2.0);
        server.stop(0);

        var down = fakeGoogle(Map.of(), "k"); // Google answers 500
        service = new RouteService(new OsrmClient(RestClient.builder(), routing),
                new GoogleRoutesClient(RestClient.builder(), down), down, redis, routing);
        assertThat(service.route(12.97, 77.60, 12.93, 77.62).source()).isEqualTo("estimate");
    }

    @Test
    void autocompleteIsLimitedToIndiaAndDetailsGiveCoordinates() throws Exception {
        var props = fakeGoogle(Map.of(
                "/v1/places:autocomplete", """
                        {"suggestions":[{"placePrediction":{"placeId":"ChIJ_pune_junction_1","text":{"text":"Pune Junction, Agarkar Nagar, Pune"},
                          "structuredFormat":{"mainText":{"text":"Pune Junction"},"secondaryText":{"text":"Agarkar Nagar, Pune, Maharashtra"}},
                          "types":["train_station","transit_station"]}},
                         {"queryPrediction":{"text":{"text":"pune junction food"}}}]}
                        """,
                "/v1/places/", """
                        {"id":"ChIJ_pune_junction_1","displayName":{"text":"Pune Junction"},
                         "formattedAddress":"Pune Junction, Agarkar Nagar, Pune, Maharashtra 411001, India",
                         "location":{"latitude":18.5286,"longitude":73.8743},"types":["train_station"],
                         "addressComponents":[{"longText":"Pune","shortText":"Pune","types":["locality","political"]},
                           {"longText":"Maharashtra","shortText":"MH","types":["administrative_area_level_1","political"]},
                           {"longText":"India","shortText":"IN","types":["country","political"]}]}
                        """), "k");
        var google = new GooglePlacesClient(RestClient.builder(), props);

        List<Place> found = google.autocomplete("pune junction", 18.5, 73.8, 5, "sess-12345678");
        assertThat(found).hasSize(1);
        Place s = found.get(0);
        assertThat(s.name()).isEqualTo("Pune Junction");
        assertThat(s.address()).isEqualTo("Agarkar Nagar, Pune, Maharashtra");
        assertThat(s.lat()).isNull();
        assertThat(s.id()).isEqualTo("google:ChIJ_pune_junction_1");
        assertThat(seen.get("/v1/places:autocomplete")).contains("\"includedRegionCodes\":[\"in\"]")
                .contains("\"sessionToken\":\"sess-12345678\"").contains("locationBias");

        Place d = google.details(s.id(), "sess-12345678");
        assertThat(d.lat()).isEqualTo(18.5286);
        assertThat(d.lon()).isEqualTo(73.8743);
        assertThat(d.city()).isEqualTo("Pune");
        assertThat(d.state()).isEqualTo("Maharashtra");
        assertThat(d.address()).isEqualTo("Agarkar Nagar, Pune, Maharashtra 411001");
        assertThat(seen.get("/v1/places/ChIJ_pune_junction_1")).startsWith("GET key=k")
                .contains("mask=id,displayName,formattedAddress,location,addressComponents,types")
                .contains("sessionToken=sess-12345678");

        assertThatThrownBy(() -> google.details("google:../../etc", null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void reverseGeocodesToStreetAddressKeepingThePin() throws Exception {
        var props = fakeGoogle(Map.of("/maps/api/geocode/json", """
                {"status":"OK","results":[{"formatted_address":"12, MG Road, Shanthala Nagar, Bengaluru, Karnataka 560001, India",
                  "types":["street_address"],
                  "address_components":[{"long_name":"12","types":["street_number"]},{"long_name":"MG Road","types":["route"]},
                    {"long_name":"Shanthala Nagar","types":["sublocality_level_1","sublocality","political"]},
                    {"long_name":"Bengaluru","types":["locality","political"]},
                    {"long_name":"Karnataka","types":["administrative_area_level_1","political"]}]}]}
                """), "k");
        Place p = new GooglePlacesClient(RestClient.builder(), props).reverse(12.97551, 77.60682);
        assertThat(p.name()).isEqualTo("12, MG Road");
        assertThat(p.city()).isEqualTo("Bengaluru");
        assertThat(p.lat()).isEqualTo(12.97551);
        assertThat(p.source()).isEqualTo("google");
        assertThat(seen.get("/maps/api/geocode/json")).contains("latlng=12.975510,77.606820").contains("region=in");
    }

    @Test
    void placeSearchFallsBackToOpenStreetMapWhenGoogleFails() throws Exception {
        var props = fakeGoogle(Map.of("/maps/api/geocode/json", "{\"status\":\"REQUEST_DENIED\"}"), "bad-key");
        @SuppressWarnings("unchecked") ValueOperations<String, String> ops = mock(ValueOperations.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenReturn(ops);
        var places = new PlacesProperties("http://127.0.0.1:9", null, null, null, null, null); // OSM down too
        var service = new PlaceService(new PhotonClient(RestClient.builder(), places),
                new GooglePlacesClient(RestClient.builder(), props), redis, places);

        assertThat(service.search("Shimla", null, null, 3)).extracting(Place::source).containsOnly("offline");
        assertThat(service.reverse(31.1048, 77.1734).name()).contains("Shimla");
    }

    private static final String SHANIWAR_WADA = """
            {"id":"ChIJ_shaniwar_wada_1","displayName":{"text":"Shaniwar Wada"},
             "formattedAddress":"Shaniwar Wada, Shaniwar Peth, Pune, Maharashtra 411030, India",
             "location":{"latitude":18.5195,"longitude":73.8553},"types":["tourist_attraction"],
             "addressComponents":[{"longText":"Pune","shortText":"Pune","types":["locality"]},
               {"longText":"Maharashtra","shortText":"MH","types":["administrative_area_level_1"]},
               {"longText":"India","shortText":"IN","types":["country"]}]}""";

    @Test
    void searchAddsGoogleTextSearchResultsToTheFiveSuggestions() throws Exception {
        var props = fakeGoogle(Map.of(
                "/v1/places:autocomplete", """
                        {"suggestions":[{"placePrediction":{"placeId":"ChIJ_shaniwar_wada_1","text":{"text":"Shaniwar Wada"},
                          "structuredFormat":{"mainText":{"text":"Shaniwar Wada"},"secondaryText":{"text":"Shaniwar Peth, Pune"}},
                          "types":["tourist_attraction"]}}]}
                        """,
                "/v1/places:searchText", "{\"places\":[" + SHANIWAR_WADA + """
                        ,{"id":"ChIJ_wada_cafe_2","displayName":{"text":"Wada Cafe"},
                          "formattedAddress":"Wada Cafe, Kasba Peth, Pune, Maharashtra 411011, India",
                          "location":{"latitude":18.5201,"longitude":73.8590},"types":["cafe"],
                          "addressComponents":[{"longText":"Pune","shortText":"Pune","types":["locality"]},
                            {"longText":"India","shortText":"IN","types":["country"]}]},
                         {"id":"ChIJ_wada_far_3","displayName":{"text":"Wada"},"formattedAddress":"Wada, Nepal",
                          "location":{"latitude":27.7,"longitude":85.3},
                          "addressComponents":[{"longText":"Nepal","shortText":"NP","types":["country"]}]}]}
                        """), "k");
        @SuppressWarnings("unchecked") ValueOperations<String, String> ops = mock(ValueOperations.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenReturn(ops);
        var places = new PlacesProperties("http://127.0.0.1:9", null, null, null, null, null);
        var service = new PlaceService(new PhotonClient(RestClient.builder(), places),
                new GooglePlacesClient(RestClient.builder(), props), redis, places);

        List<Place> found = service.search("wada", 18.52, 73.85, 10, "sess-12345678");
        assertThat(found).extracting(Place::name).containsExactly("Shaniwar Wada", "Wada Cafe"); // merged, Nepal dropped
        assertThat(found.get(0).address()).isEqualTo("Shaniwar Peth, Pune"); // the suggestion's wording…
        assertThat(found.get(0).lat()).isEqualTo(18.5195);                     // …with Google's coordinates
        assertThat(found.get(1).city()).isEqualTo("Pune");
        assertThat(seen.get("/v1/places:searchText")).startsWith("POST key=k")
                .contains("mask=" + GooglePlacesClient.LIST_MASK).contains("\"pageSize\":10").contains("locationBias");
    }

    @Test
    void nearbyListsPlacesAroundThePickupAndNamesPinsWhenGeocodingIsRefused() throws Exception {
        var props = fakeGoogle(Map.of(
                "/maps/api/geocode/json", "{\"status\":\"REQUEST_DENIED\"}",
                "/v1/places:searchNearby", "{\"places\":[" + SHANIWAR_WADA + "]}"), "k");
        @SuppressWarnings("unchecked") ValueOperations<String, String> ops = mock(ValueOperations.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenReturn(ops);
        var places = new PlacesProperties("http://127.0.0.1:9", null, null, null, null, null);
        var service = new PlaceService(new PhotonClient(RestClient.builder(), places),
                new GooglePlacesClient(RestClient.builder(), props), redis, places);

        assertThat(service.nearby(18.5196, 73.8554, 12)).extracting(Place::name).containsExactly("Shaniwar Wada");
        assertThat(seen.get("/v1/places:searchNearby")).contains("\"rankPreference\":\"DISTANCE\"");

        Place on = service.reverse(18.5195, 73.8553);
        assertThat(on.name()).isEqualTo("Shaniwar Wada");
        Place near = service.reverse(18.5200, 73.8560); // ~90 m away
        assertThat(near.name()).isEqualTo("Near Shaniwar Wada");
        assertThat(near.lat()).isEqualTo(18.5200); // the pin stays put
        assertThat(near.source()).isEqualTo("google");
    }

    @Test
    void googleIsOffWithoutAKey() {
        assertThat(new GoogleMapsProperties(" ", null, null, null, null, null, null, null).enabled()).isFalse();
        assertThat(new GoogleMapsProperties("abc", null, null, null, null, null, null, null).toString()).doesNotContain("abc");
    }
}
