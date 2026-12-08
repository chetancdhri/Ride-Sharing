package com.rideshare.common.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

/**
 * Login tokens are stateless, so signing out and deleting an account need a deny list: Redis remembers
 * <pre>
 *   auth:revoked:{jti}            one token (signed out), until it would have expired anyway
 *   auth:revoked-before:{subject} every token of this person issued up to this time (account deleted)
 * </pre>
 * Every service checks both on each request. If Redis cannot be reached the check is skipped (logged): the
 * services cannot do their work without Redis anyway, and failing closed would sign everybody out.
 */
public class TokenRevocation {

    private static final Logger log = LoggerFactory.getLogger(TokenRevocation.class);
    private final StringRedisTemplate redis;
    private final JwtProperties props;
    private final Clock clock;

    public TokenRevocation(StringRedisTemplate redis, JwtProperties props, Clock clock) {
        this.redis = redis;
        this.props = props;
        this.clock = clock;
    }

    /** Signs out one token. */
    public void revoke(String jti, Instant expiresAt) {
        if (jti == null) return;
        Duration left = Duration.between(clock.instant(), expiresAt == null ? clock.instant().plus(props.userTtl()) : expiresAt);
        if (left.isNegative() || left.isZero()) return;
        redis.opsForValue().set("auth:revoked:" + jti, "1", left.plusMinutes(1));
    }

    /** Signs out every token this person holds now (their account was deleted). */
    public void revokeAll(String subject) {
        Duration longest = props.userTtl().compareTo(props.adminTtl()) > 0 ? props.userTtl() : props.adminTtl();
        redis.opsForValue().set("auth:revoked-before:" + subject, Long.toString(clock.instant().getEpochSecond()),
                longest.plusMinutes(1));
    }

    public boolean isRevoked(String jti, String subject, Instant issuedAt) {
        List<String> v = redis.opsForValue().multiGet(List.of("auth:revoked:" + (jti == null ? "-" : jti),
                "auth:revoked-before:" + subject));
        if (v == null) return false;
        if (v.get(0) != null) return true;
        String before = v.get(1);
        return before != null && issuedAt != null && issuedAt.getEpochSecond() <= Long.parseLong(before);
    }

    public OAuth2TokenValidator<Jwt> validator() {
        return jwt -> {
            try {
                if (isRevoked(jwt.getId(), jwt.getSubject(), jwt.getIssuedAt())) {
                    return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token",
                            "This login has been signed out", null));
                }
            } catch (RuntimeException e) {
                log.warn("Could not check signed-out tokens ({}); allowing the request", e.toString());
            }
            return OAuth2TokenValidatorResult.success();
        };
    }
}
