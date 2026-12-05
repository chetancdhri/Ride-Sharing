package com.rideshare.trip.auth;

import com.rideshare.common.security.JwtProperties;
import com.rideshare.common.security.Tokens;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Clock;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class AuthServiceTest {

    private LettuceConnectionFactory factory;
    private AuthService auth;
    private final Tokens tokens = new Tokens(new JwtProperties("test-secret-test-secret-test-secret-0123", "safar",
            null, null, null), Clock.systemUTC());

    @BeforeEach
    void setUp() {
        var cfg = new RedisStandaloneConfiguration(System.getenv().getOrDefault("REDIS_HOST", "localhost"),
                Integer.parseInt(System.getenv().getOrDefault("REDIS_PORT", "6379")));
        cfg.setDatabase(13);
        factory = new LettuceConnectionFactory(cfg);
        factory.afterPropertiesSet();
        var redis = new StringRedisTemplate(factory);
        try {
            redis.getConnectionFactory().getConnection().ping();
        } catch (Exception e) {
            factory.destroy();
            assumeTrue(false, "Redis not reachable, skipping: " + e.getMessage());
        }
        redis.getConnectionFactory().getConnection().serverCommands().flushDb();
        auth = new AuthService(redis, tokens, new AuthProperties(true, "s3cret-admin", null, 3, 4), null);
    }

    @AfterEach
    void tearDown() {
        if (factory != null) factory.destroy();
    }

    @Test
    void codeLoginIssuesATokenForThatNumberOnly() throws Exception {
        var sent = auth.sendCode("+91 98765 43210", AuthService.Kind.RIDER);
        assertThat(sent.devOtp()).hasSize(6);
        var issued = auth.verify("9876543210", AuthService.Kind.RIDER, sent.devOtp(), "Priya");
        assertThat(issued.subject()).isEqualTo("rider-9876543210");
        var claims = SignedJWT.parse(issued.token()).getJWTClaimsSet();
        assertThat(claims.getStringListClaim("roles")).containsExactly("RIDER");
        assertThat(claims.getStringClaim("name")).isEqualTo("Priya");
        // A code works once.
        assertThatThrownBy(() -> auth.verify("9876543210", AuthService.Kind.RIDER, sent.devOtp(), null))
                .isInstanceOf(AuthService.LoginFailed.class);
    }

    @Test
    void wrongCodesAreLimited() {
        var sent = auth.sendCode("9876543210", AuthService.Kind.DRIVER);
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> auth.verify("9876543210", AuthService.Kind.DRIVER, "000000", null))
                    .hasMessageContaining("not right");
        }
        assertThatThrownBy(() -> auth.verify("9876543210", AuthService.Kind.DRIVER, sent.devOtp(), null))
                .hasMessageContaining("Too many wrong codes");
    }

    @Test
    void riderCodeDoesNotLogInAsDriver() {
        var sent = auth.sendCode("9876543210", AuthService.Kind.RIDER);
        assertThatThrownBy(() -> auth.verify("9876543210", AuthService.Kind.DRIVER, sent.devOtp(), null))
                .isInstanceOf(AuthService.LoginFailed.class);
    }

    @Test
    void codeRequestsAreRateLimitedAndNumbersValidated() {
        for (int i = 0; i < 4; i++) auth.sendCode("9876543210", AuthService.Kind.RIDER);
        assertThatThrownBy(() -> auth.sendCode("9876543210", AuthService.Kind.RIDER)).isInstanceOf(AuthService.TooManyRequests.class);
        assertThatThrownBy(() -> auth.sendCode("12345", AuthService.Kind.RIDER)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void adminPassword() {
        assertThat(auth.admin("s3cret-admin").roles()).containsExactly("ADMIN");
        assertThatThrownBy(() -> auth.admin("wrong")).isInstanceOf(AuthService.LoginFailed.class);
    }
}
