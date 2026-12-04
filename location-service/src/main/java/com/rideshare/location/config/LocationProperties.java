package com.rideshare.location.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/**
 * @param heartbeatTtl  a driver with no location ping for this long is treated as gone
 * @param maxRadiusKm   upper bound on search radius, protects Redis from huge GEOSEARCH scans
 * @param maxResults    upper bound on results per search
 * @param grpcPort      port of the internal gRPC server
 */
@ConfigurationProperties(prefix = "location")
public record LocationProperties(Duration heartbeatTtl, double maxRadiusKm, int maxResults, int grpcPort) {
    public LocationProperties {
        if (heartbeatTtl == null) heartbeatTtl = Duration.ofSeconds(60);
        if (maxRadiusKm <= 0) maxRadiusKm = 25;
        if (maxResults <= 0) maxResults = 50;
        if (grpcPort <= 0) grpcPort = 9090;
    }
}
