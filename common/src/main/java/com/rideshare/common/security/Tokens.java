package com.rideshare.common.security;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Issues the platform's signed tokens. Validation is Spring Security's (see {@link PlatformSecurity}). */
public class Tokens {

    public record Issued(String token, String subject, List<String> roles, Instant expiresAt) {
    }

    private final JwtProperties props;
    private final Clock clock;

    public Tokens(JwtProperties props, Clock clock) {
        this.props = props;
        this.clock = clock;
        props.key(); // fail at startup, not at first login, if the secret is missing
    }

    public Issued issue(String subject, List<String> roles, Duration ttl, Map<String, Object> claims) {
        Instant now = clock.instant();
        Instant exp = now.plus(ttl);
        JWTClaimsSet.Builder b = new JWTClaimsSet.Builder()
                .issuer(props.issuer())
                .subject(subject)
                .jwtID(UUID.randomUUID().toString())
                .issueTime(Date.from(now))
                .expirationTime(Date.from(exp))
                .claim("roles", roles);
        claims.forEach(b::claim);
        try {
            SignedJWT jwt = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256), b.build());
            jwt.sign(new MACSigner(props.key()));
            return new Issued(jwt.serialize(), subject, roles, exp);
        } catch (JOSEException e) {
            throw new IllegalStateException("Could not sign token", e);
        }
    }

    public JwtProperties properties() {
        return props;
    }
}
