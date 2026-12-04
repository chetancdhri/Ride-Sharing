package com.rideshare.matching.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;
import java.util.List;

/**
 * @param searchRadiiKm    expanding-ring search: try close drivers first, widen only if needed
 * @param candidateLimit   drivers fetched per ring
 * @param lockTtl          how long a reserved driver stays off-limits to other matchers; must exceed
 *                         the lag until location-service consumes ride.matched and marks them BUSY
 * @param ratingWeight     km of extra distance a rider "pays" per rating star below 5
 * @param etaSpeedKmh      average city speed for pickup ETA
 * @param locationTarget   gRPC target of location-service
 * @param locationDeadline per-call gRPC deadline
 */
@ConfigurationProperties(prefix = "matching")
public record MatchingProperties(List<Double> searchRadiiKm, int candidateLimit, Duration lockTtl,
                                 double ratingWeight, double etaSpeedKmh, String locationTarget,
                                 Duration locationDeadline) {
}
