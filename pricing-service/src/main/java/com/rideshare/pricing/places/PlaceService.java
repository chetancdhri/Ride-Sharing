package com.rideshare.pricing.places;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rideshare.common.geo.GeoUtils;
import com.rideshare.pricing.google.GooglePlacesClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Address search and reverse geocoding for anywhere in India. Answers are cached in Redis (addresses rarely
 * change), so typing the same thing or dropping a pin on the same spot costs one geocoder call. When the
 * geocoder is unreachable, search falls back to the built-in city list and reverse geocoding to "Near <city>".
 * With a Google Maps key, Google answers first (not cached: Google's terms) and OpenStreetMap is the fallback.
 */
@Service
public class PlaceService {

    private static final Logger log = LoggerFactory.getLogger(PlaceService.class);
    private static final ObjectMapper JSON = new ObjectMapper();
    /** Most places one search returns (Google's text search gives up to 20). */
    public static final int MAX_RESULTS = 20;
    private static final TypeReference<List<Place>> PLACES = new TypeReference<>() {
    };

    private final PhotonClient photon;
    private final GooglePlacesClient google;
    private final StringRedisTemplate redis;
    private final PlacesProperties props;

    @org.springframework.beans.factory.annotation.Autowired
    public PlaceService(PhotonClient photon, GooglePlacesClient google, StringRedisTemplate redis, PlacesProperties props) {
        this.photon = photon;
        this.google = google;
        this.redis = redis;
        this.props = props;
    }

    public PlaceService(PhotonClient photon, StringRedisTemplate redis, PlacesProperties props) {
        this(photon, null, redis, props);
    }

    private boolean useGoogle() {
        return google != null && google.enabled();
    }

    public List<Place> search(String query, Double lat, Double lon, int limit) {
        return search(query, lat, lon, limit, null);
    }

    /** @param session a token the app makes per search box use; Google bills autocomplete + details in one session once */
    public List<Place> search(String query, Double lat, Double lon, int limit, String session) {
        String q = query == null ? "" : query.trim().replaceAll("\\s+", " ");
        if (q.length() < 2 || q.length() > 120) {
            throw new IllegalArgumentException("Type 2 to 120 characters to search");
        }
        if (lat != null && lon != null) {
            GeoUtils.validate(lat, lon);
        }
        int n = Math.max(1, Math.min(limit, MAX_RESULTS));
        if (useGoogle()) {
            List<Place> found = googleSearch(q, lat, lon, n, cleanSession(session));
            if (!found.isEmpty()) {
                return found;
            }
        }
        // Results near the user rank first, so the cache key includes the bias area (~11 km).
        String key = String.format(Locale.ROOT, "places:s:%s:%s:%d", q.toLowerCase(Locale.ROOT),
                lat == null || lon == null ? "-" : String.format(Locale.ROOT, "%.1f,%.1f", lat, lon), n);
        List<Place> cached = read(key, PLACES);
        if (cached != null) {
            return cached;
        }
        try {
            List<Place> found = photon.search(q, lat, lon, n);
            if (found.isEmpty()) {
                found = offline(q, lat, lon, n); // e.g. a city name typed with a typo the geocoder missed
            }
            write(key, found, props.searchCacheTtl());
            return found;
        } catch (RuntimeException e) {
            log.debug("Geocoder unavailable ({}), searching the city list", e.toString());
            return offline(q, lat, lon, n);
        }
    }

    /**
     * Google's suggestions and Google's full text search together: autocomplete is best at what you're typing
     * but stops at 5; text search adds every other matching place (up to 20, with coordinates). Both run at once.
     */
    private List<Place> googleSearch(String q, Double lat, Double lon, int n, String session) {
        CompletableFuture<List<Place>> text = CompletableFuture.supplyAsync(() -> google.textSearch(q, lat, lon, n));
        List<Place> suggestions = List.of();
        try {
            suggestions = google.autocomplete(q, lat, lon, n, session);
        } catch (RuntimeException e) {
            log.debug("Google autocomplete unavailable ({})", e.toString());
        }
        List<Place> more = List.of();
        try {
            more = text.get(4, TimeUnit.SECONDS);
        } catch (Exception e) {
            text.cancel(true);
            log.debug("Google text search unavailable ({})", e.toString());
        }
        if (suggestions.isEmpty() && more.isEmpty()) {
            log.debug("Google Places gave nothing for '{}', using OpenStreetMap", q);
        }
        return merge(suggestions, more, n);
    }

    /** Suggestions first; a place found by both keeps the suggestion's wording and gains the coordinates. */
    static List<Place> merge(List<Place> suggestions, List<Place> more, int n) {
        Map<String, Place> located = new HashMap<>();
        for (Place p : more) {
            if (p.id() != null) located.putIfAbsent(p.id(), p);
        }
        Map<String, Place> out = new LinkedHashMap<>();
        for (Place s : suggestions) {
            Place full = s.id() == null ? null : located.get(s.id());
            Place p = full == null ? s
                    : new Place(s.name(), s.address(), full.city(), full.state(), full.lat(), full.lon(), s.kind(), s.source(), s.id());
            out.putIfAbsent(dedupeKey(p), p);
        }
        for (Place p : more) {
            out.putIfAbsent(dedupeKey(p), p);
        }
        return out.values().stream().limit(n).toList();
    }

    private static String dedupeKey(Place p) {
        return p.id() != null ? p.id() : (p.name() + "|" + p.address()).toLowerCase(Locale.ROOT);
    }

    /** Places around a point, nearest first (Google only; empty without it). */
    public List<Place> nearby(double lat, double lon, int limit) {
        GeoUtils.validate(lat, lon);
        if (!useGoogle() || !props.inIndia(lat, lon)) {
            return List.of();
        }
        try {
            return google.nearby(lat, lon, 1_500, Math.max(1, Math.min(limit, MAX_RESULTS)));
        } catch (RuntimeException e) {
            log.debug("Google nearby search unavailable ({})", e.toString());
            return List.of();
        }
    }

    public Place reverse(double lat, double lon) {
        GeoUtils.validate(lat, lon);
        if (!props.inIndia(lat, lon)) {
            return new Place("Outside India", coords(lat, lon), null, null, lat, lon, "outside", "offline");
        }
        if (useGoogle()) {
            try {
                Place p = google.reverse(lat, lon);
                if (p != null) {
                    return p;
                }
            } catch (RuntimeException e) {
                log.debug("Google Geocoding unavailable ({}), trying Google places at the pin", e.toString());
            }
            Place at = closestGooglePlace(lat, lon);
            if (at != null) {
                return at;
            }
        }
        String key = String.format(Locale.ROOT, "places:r:%.4f,%.4f", lat, lon);
        Place cached = read(key, new TypeReference<>() {
        });
        if (cached != null) {
            return new Place(cached.name(), cached.address(), cached.city(), cached.state(), lat, lon, cached.kind(), cached.source());
        }
        try {
            Place p = photon.reverse(lat, lon);
            if (p != null) {
                write(key, p, props.reverseCacheTtl());
                return p;
            }
        } catch (RuntimeException e) {
            log.debug("Geocoder unavailable ({}), naming the nearest city", e.toString());
        }
        return nearCity(lat, lon);
    }

    /**
     * Names a pin after the Google place on it ("Shaniwar Wada", or "Near Shaniwar Wada" up to 150 m away) when
     * the Geocoding API is not available to the key. The pin itself never moves.
     */
    private Place closestGooglePlace(double lat, double lon) {
        try {
            List<Place> around = google.nearby(lat, lon, 150, 1);
            if (around.isEmpty()) return null;
            Place p = around.get(0);
            double m = GeoUtils.haversineKm(lat, lon, p.lat(), p.lon()) * 1000;
            String name = m <= 30 ? p.name() : "Near " + p.name();
            return new Place(name, p.address(), p.city(), p.state(), lat, lon, p.kind(), "google", null);
        } catch (RuntimeException e) {
            log.debug("Google nearby search unavailable ({}), using OpenStreetMap", e.toString());
            return null;
        }
    }

    /** Coordinates of a Google suggestion the user picked. */
    public Place details(String id, String session) {
        if (id == null || !id.startsWith(GooglePlacesClient.ID_PREFIX)) {
            throw new IllegalArgumentException("Unknown place id");
        }
        if (!useGoogle()) {
            throw new IllegalArgumentException("Google Maps is not configured");
        }
        Place p = google.details(id, cleanSession(session));
        if (p == null || p.lat() == null || !props.inIndia(p.lat(), p.lon())) {
            throw new IllegalArgumentException("That place is not in India");
        }
        return p;
    }

    private static String cleanSession(String s) {
        return s != null && s.matches("[A-Za-z0-9-]{8,64}") ? s : null;
    }

    public List<IndianCities.City> cities() {
        return IndianCities.ALL;
    }

    private static List<Place> offline(String q, Double lat, Double lon, int n) {
        return IndianCities.search(q, lat, lon, n).stream().map(IndianCities.City::toPlace).toList();
    }

    static Place nearCity(double lat, double lon) {
        IndianCities.City c = IndianCities.nearest(lat, lon);
        double km = GeoUtils.haversineKm(lat, lon, c.lat(), c.lon());
        String name = km < 25 ? (km < 2 ? c.name() : "Near " + c.name()) : coords(lat, lon);
        return new Place(name, km < 25 ? coords(lat, lon) + " · " + c.state() : String.format(Locale.ROOT, "%.0f km from %s", km, c.name()),
                km < 25 ? c.name() : null, c.state(), lat, lon, "point", "offline");
    }

    private static String coords(double lat, double lon) {
        return String.format(Locale.ROOT, "%.5f, %.5f", lat, lon);
    }

    private <T> T read(String key, TypeReference<T> type) {
        try {
            String json = redis.opsForValue().get(key);
            return json == null ? null : JSON.readValue(json, type);
        } catch (Exception e) {
            return null;
        }
    }

    private void write(String key, Object value, Duration ttl) {
        try {
            redis.opsForValue().set(key, JSON.writeValueAsString(value), ttl);
        } catch (Exception e) {
            log.debug("Could not cache {}: {}", key, e.toString());
        }
    }
}
