package com.rideshare.pricing;

import com.rideshare.common.security.PlatformSecurity;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;

/** Who may call what. Ownership (your own rides, your own driver account) is checked in the controllers. */
@Configuration
public class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http) throws Exception {
        return PlatformSecurity.base(http).authorizeHttpRequests(a -> a
                .requestMatchers("/actuator/health/**", "/actuator/info", "/error").permitAll()
                .requestMatchers("/api/v1/pricing/zones").hasAnyRole("ADMIN", "SERVICE")
                .requestMatchers("/api/v1/pricing/**", "/api/v1/routes/**", "/api/v1/routes", "/api/v1/places/**", "/api/v1/places").authenticated()
                .requestMatchers("/actuator/**").hasRole("ADMIN")
                .anyRequest().denyAll()
        ).build();
    }
}
