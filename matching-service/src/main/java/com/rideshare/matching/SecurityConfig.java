package com.rideshare.matching;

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
                // matching-service has no public API: it works on Kafka events and gRPC.
                .requestMatchers("/actuator/**").hasRole("ADMIN")
                .anyRequest().denyAll()
        ).build();
    }
}
