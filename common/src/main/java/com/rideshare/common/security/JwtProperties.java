package com.rideshare.common.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.nio.charset.StandardCharsets;
import java.time.Duration;

/**
 * Shared signing key for the platform's JWTs (HS256). Every service gets the same secret (JWT_SECRET), so a
 * token issued at login is accepted everywhere. run.sh generates one per machine; never commit it.
 *
 * @param userTtl    how long a traveller or driver stays signed in
 * @param adminTtl   how long an admin session lasts
 * @param serviceTtl lifetime of the tokens services mint for calling each other
 */
@ConfigurationProperties(prefix = "security.jwt")
public record JwtProperties(String secret, String issuer, Duration userTtl, Duration adminTtl, Duration serviceTtl) {

    public JwtProperties {
        if (issuer == null || issuer.isBlank()) issuer = "safar";
        if (userTtl == null) userTtl = Duration.ofDays(30);
        if (adminTtl == null) adminTtl = Duration.ofHours(12);
        if (serviceTtl == null) serviceTtl = Duration.ofMinutes(10);
    }

    public byte[] key() {
        if (secret == null || secret.getBytes(StandardCharsets.UTF_8).length < 32) {
            throw new IllegalStateException("JWT_SECRET must be set to at least 32 characters (run.sh generates one; "
                    + "for Docker it comes from docker-compose.yml). It must be the same for every service.");
        }
        return secret.getBytes(StandardCharsets.UTF_8);
    }
}
