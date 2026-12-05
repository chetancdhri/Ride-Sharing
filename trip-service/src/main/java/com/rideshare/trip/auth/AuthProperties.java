package com.rideshare.trip.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/**
 * @param devOtp        no SMS gateway is wired up: show the login code in the API response (and so in the app).
 *                      Turn off in production once an SMS provider sends the codes.
 * @param adminPassword password for the admin console (ADMIN_PASSWORD); blank disables admin login
 */
@ConfigurationProperties(prefix = "auth")
public record AuthProperties(boolean devOtp, String adminPassword, Duration otpTtl, int maxAttempts, int maxCodesPerHour) {

    public AuthProperties {
        if (otpTtl == null) otpTtl = Duration.ofMinutes(5);
        if (maxAttempts <= 0) maxAttempts = 5;
        if (maxCodesPerHour <= 0) maxCodesPerHour = 6;
    }
}
