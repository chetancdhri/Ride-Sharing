package com.rideshare.pricing.places;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/**
 * @param baseUrl a Photon geocoder (OpenStreetMap data, search-as-you-type). The public komoot instance by default;
 *                for production traffic host your own with an India extract.
 * @param bbox    India's bounding box (minLon,minLat,maxLon,maxLat): results are limited to it, then to country IN
 */
@ConfigurationProperties(prefix = "places")
public record PlacesProperties(String baseUrl, Duration connectTimeout, Duration readTimeout, String bbox,
                               Duration searchCacheTtl, Duration reverseCacheTtl) {

    public PlacesProperties {
        if (baseUrl == null || baseUrl.isBlank()) baseUrl = "https://photon.komoot.io";
        if (connectTimeout == null) connectTimeout = Duration.ofSeconds(1);
        if (readTimeout == null) readTimeout = Duration.ofSeconds(3);
        if (bbox == null || bbox.isBlank()) bbox = "68.1,6.5,97.5,37.1";
        if (searchCacheTtl == null) searchCacheTtl = Duration.ofDays(7);
        if (reverseCacheTtl == null) reverseCacheTtl = Duration.ofDays(30);
    }

    public boolean inIndia(double lat, double lon) {
        String[] b = bbox.split(",");
        return lon >= Double.parseDouble(b[0]) && lat >= Double.parseDouble(b[1])
                && lon <= Double.parseDouble(b[2]) && lat <= Double.parseDouble(b[3]);
    }
}
