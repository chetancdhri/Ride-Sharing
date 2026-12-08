package com.rideshare.common.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;

import javax.crypto.spec.SecretKeySpec;
import java.time.Clock;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/**
 * Security shared by all services: stateless, every API call carries a Bearer JWT signed with JWT_SECRET,
 * the token's "roles" claim becomes ROLE_* authorities, and 401/403 answers are RFC 7807 JSON with a reason.
 * Each service adds its own URL rules on top of {@link #base(HttpSecurity)}.
 */
@Configuration
@EnableConfigurationProperties(JwtProperties.class)
public class PlatformSecurity {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Bean
    public Tokens tokens(JwtProperties props) {
        return new Tokens(props, Clock.systemUTC());
    }

    @Bean
    public ServiceTokens serviceTokens(Tokens tokens, @Value("${spring.application.name:service}") String name) {
        return new ServiceTokens(tokens, name, Clock.systemUTC());
    }

    @Bean
    public Pseudonyms pseudonyms(JwtProperties props) {
        return new Pseudonyms(props);
    }

    @Bean
    public TokenRevocation tokenRevocation(ObjectProvider<StringRedisTemplate> redis, JwtProperties props) {
        StringRedisTemplate r = redis.getIfAvailable();
        return r == null ? null : new TokenRevocation(r, props, Clock.systemUTC());
    }

    @Bean
    public AuditLog auditLog(ObjectProvider<StringRedisTemplate> redis) {
        StringRedisTemplate r = redis.getIfAvailable();
        return r == null ? null : new AuditLog(r, Clock.systemUTC());
    }

    @Bean
    public JwtDecoder jwtDecoder(JwtProperties props, ObjectProvider<TokenRevocation> revocation) {
        NimbusJwtDecoder decoder = NimbusJwtDecoder
                .withSecretKey(new SecretKeySpec(props.key(), "HmacSHA256"))
                .macAlgorithm(MacAlgorithm.HS256)
                .build();
        List<OAuth2TokenValidator<Jwt>> validators = new java.util.ArrayList<>();
        validators.add(JwtValidators.createDefaultWithIssuer(props.issuer()));
        TokenRevocation r = revocation.getIfAvailable();
        if (r != null) validators.add(r.validator()); // signed-out tokens and deleted accounts
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(validators));
        return decoder;
    }

    public static JwtAuthenticationConverter rolesConverter() {
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(jwt -> {
            Object roles = jwt.getClaims().get("roles");
            Collection<GrantedAuthority> out = new java.util.ArrayList<>();
            if (roles instanceof List<?> list) {
                for (Object r : list) out.add(new SimpleGrantedAuthority("ROLE_" + r));
            }
            return out;
        });
        return converter;
    }

    /** Stateless bearer-token API; public health/info; JSON errors. */
    public static HttpSecurity base(HttpSecurity http) throws Exception {
        return http
                // No cookies or sessions: tokens travel in the Authorization header, so CSRF does not apply.
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .oauth2ResourceServer(o -> o
                        .jwt(j -> j.jwtAuthenticationConverter(rolesConverter()))
                        .authenticationEntryPoint((req, res, e) -> problem(res, HttpStatus.UNAUTHORIZED,
                                "Please sign in again (missing or expired login token)."))
                        .accessDeniedHandler((req, res, e) -> problem(res, HttpStatus.FORBIDDEN, e.getMessage())))
                .exceptionHandling(e -> e
                        .authenticationEntryPoint((req, res, ex) -> problem(res, HttpStatus.UNAUTHORIZED,
                                "Please sign in again (missing or expired login token)."))
                        .accessDeniedHandler((req, res, ex) -> problem(res, HttpStatus.FORBIDDEN,
                                ex.getMessage() == null || ex.getMessage().equals("Access Denied")
                                        ? "You don't have access to this." : ex.getMessage())));
    }

    private static void problem(jakarta.servlet.http.HttpServletResponse res, HttpStatus status, String detail)
            throws java.io.IOException {
        res.setStatus(status.value());
        res.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        res.getWriter().write(JSON.writeValueAsString(Map.of(
                "type", "about:blank", "title", status.getReasonPhrase(), "status", status.value(), "detail", detail)));
    }
}
