package com.rideshare.pricing.routing;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/**
 * @param baseUrl        an OSRM server (the public demo by default; run your own for production traffic)
 * @param trafficFactor  OSRM assumes free-flowing roads: driving times are multiplied by this for city traffic
 * @param fallbackKmh    average speed for estimated routes when the routing engine is down
 * @param cacheTtl       how long a computed route is reused (roads don't change often)
 */
@ConfigurationProperties(prefix = "routing")
public record RoutingProperties(String baseUrl, Duration connectTimeout, Duration readTimeout,
                                double trafficFactor, double roadFactor, double fallbackKmh, Duration cacheTtl) {

    public RoutingProperties {
        if (baseUrl == null || baseUrl.isBlank()) baseUrl = "https://router.project-osrm.org";
        if (connectTimeout == null) connectTimeout = Duration.ofSeconds(1);
        if (readTimeout == null) readTimeout = Duration.ofSeconds(3);
        if (trafficFactor <= 0) trafficFactor = 1.6;
        if (roadFactor <= 0) roadFactor = 1.3;
        if (fallbackKmh <= 0) fallbackKmh = 22;
        if (cacheTtl == null) cacheTtl = Duration.ofHours(12);
    }
}
