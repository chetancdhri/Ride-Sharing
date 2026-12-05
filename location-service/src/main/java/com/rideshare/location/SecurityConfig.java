package com.rideshare.location;

import com.rideshare.common.security.PlatformSecurity;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;

/** Who may call what. Ownership (your own rides, your own driver account) is checked in the controllers. */
@Configuration
public class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http) throws Exception {
        return PlatformSecurity.base(http).authorizeHttpRequests(a -> a
                .requestMatchers("/actuator/health/**", "/actuator/info", "/error").permitAll()
                // The full fleet list is for operations and the simulator; everything else any signed-in user.
                .requestMatchers(HttpMethod.GET, "/api/v1/drivers").hasAnyRole("ADMIN", "SIMULATOR")
                .requestMatchers("/api/v1/drivers/**").authenticated()
                .requestMatchers("/actuator/**").hasRole("ADMIN")
                .anyRequest().denyAll()
        ).build();
    }
}
