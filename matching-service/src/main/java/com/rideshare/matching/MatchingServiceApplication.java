package com.rideshare.matching;

import com.rideshare.common.kafka.KafkaPlatformConfig;
import com.rideshare.common.security.PlatformSecurity;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;

import java.time.Clock;

@SpringBootApplication
@ConfigurationPropertiesScan
@Import({KafkaPlatformConfig.class, PlatformSecurity.class})
public class MatchingServiceApplication {
    public static void main(String[] args) {
        SpringApplication.run(MatchingServiceApplication.class, args);
    }

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
