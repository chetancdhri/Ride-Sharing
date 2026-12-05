package com.rideshare.pricing.google;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/**
 * Google Maps Platform, used when an API key is configured (GOOGLE_MAPS_API_KEY); otherwise, and whenever Google
 * is unreachable, routing and search use the open-data providers (OSRM, Photon).
 * The key needs the Routes API, Places API (New) and Geocoding API enabled; restrict it to those APIs and to the
 * server's IP addresses. It never leaves the server.
 *
 * @param routeCacheTtl Google's driving times include live traffic, so routes are reused only briefly
 */
@ConfigurationProperties(prefix = "google.maps")
public record GoogleMapsProperties(String apiKey, String routesUrl, String placesUrl, String geocodeUrl,
                                   Duration connectTimeout, Duration readTimeout, Duration routeCacheTtl,
                                   String language) {

    public GoogleMapsProperties {
        if (apiKey == null) apiKey = "";
        apiKey = apiKey.trim();
        if (routesUrl == null || routesUrl.isBlank()) routesUrl = "https://routes.googleapis.com";
        if (placesUrl == null || placesUrl.isBlank()) placesUrl = "https://places.googleapis.com";
        if (geocodeUrl == null || geocodeUrl.isBlank()) geocodeUrl = "https://maps.googleapis.com";
        if (connectTimeout == null) connectTimeout = Duration.ofSeconds(1);
        if (readTimeout == null) readTimeout = Duration.ofSeconds(3);
        if (routeCacheTtl == null) routeCacheTtl = Duration.ofMinutes(5);
        if (language == null || language.isBlank()) language = "en-IN";
    }

    public boolean enabled() {
        return !apiKey.isEmpty();
    }

    @Override
    public String toString() { // never log the key
        return "GoogleMapsProperties[enabled=" + enabled() + ", routesUrl=" + routesUrl + ", placesUrl=" + placesUrl + "]";
    }
}
