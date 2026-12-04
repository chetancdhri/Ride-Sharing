package com.rideshare.trip.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.client.ClientHttpRequestFactories;
import org.springframework.boot.web.client.ClientHttpRequestFactorySettings;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;

import java.time.Duration;

@Configuration
public class PricingClientConfig {

    /** Tight timeouts: a slow pricing call is worse than a fast fallback on the booking path. */
    @Bean
    public RestClient pricingRestClient(RestClient.Builder builder,
                                        @Value("${clients.pricing.base-url}") String baseUrl,
                                        @Value("${clients.pricing.connect-timeout:300ms}") Duration connectTimeout,
                                        @Value("${clients.pricing.read-timeout:800ms}") Duration readTimeout) {
        var settings = ClientHttpRequestFactorySettings.DEFAULTS
                .withConnectTimeout(connectTimeout)
                .withReadTimeout(readTimeout);
        return builder.baseUrl(baseUrl)
                .requestFactory(ClientHttpRequestFactories.get(settings))
                .build();
    }
}
