package com.rideshare.pricing.places;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.rideshare.common.geo.GeoUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.List;
import java.util.Locale;

/**
 * Address search and reverse geocoding for anywhere in India. Answers are cached in Redis (addresses rarely
 * change), so typing the same thing or dropping a pin on the same spot costs one geocoder call. When the
 * geocoder is unreachable, search falls back to the built-in city list and reverse geocoding to "Near <city>".
 */
@Service
public class PlaceService {

    private static final Logger log = LoggerFactory.getLogger(PlaceService.class);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final TypeReference<List<Place>> PLACES = new TypeReference<>() {
    };

    private final PhotonClient photon;
    private final StringRedisTemplate redis;
    private final PlacesProperties props;

    public PlaceService(PhotonClient photon, StringRedisTemplate redis, PlacesProperties props) {
        this.photon = photon;
        this.redis = redis;
        this.props = props;
    }

    public List<Place> search(String query, Double lat, Double lon, int limit) {
        String q = query == null ? "" : query.trim().replaceAll("\\s+", " ");
        if (q.length() < 2 || q.length() > 120) {
            throw new IllegalArgumentException("Type 2 to 120 characters to search");
        }
        if (lat != null && lon != null) {
            GeoUtils.validate(lat, lon);
        }
        int n = Math.max(1, Math.min(limit, 10));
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

    public Place reverse(double lat, double lon) {
        GeoUtils.validate(lat, lon);
        if (!props.inIndia(lat, lon)) {
            return new Place("Outside India", coords(lat, lon), null, null, lat, lon, "outside", "offline");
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
