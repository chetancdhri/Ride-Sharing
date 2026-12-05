package com.rideshare.common.security;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/** A short-lived SERVICE token this service sends when calling another one, renewed before it expires. */
public class ServiceTokens {

    private final Tokens tokens;
    private final String serviceName;
    private final Clock clock;
    private volatile Tokens.Issued current;

    public ServiceTokens(Tokens tokens, String serviceName, Clock clock) {
        this.tokens = tokens;
        this.serviceName = serviceName;
        this.clock = clock;
    }

    public String bearer() {
        Tokens.Issued t = current;
        if (t == null || clock.instant().plus(Duration.ofMinutes(1)).isAfter(t.expiresAt())) {
            t = tokens.issue("service:" + serviceName, List.of(Roles.SERVICE), tokens.properties().serviceTtl(), Map.of());
            current = t;
        }
        return "Bearer " + t.token();
    }
}
