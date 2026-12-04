package com.rideshare.pricing.domain;

import com.rideshare.pricing.config.PricingProperties;
import com.rideshare.proto.location.VehicleType;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class FareCalculatorTest {

    private final PricingProperties props = new PricingProperties("USD", Duration.ofMinutes(2), 1.0,
            Map.of(VehicleType.CAR, new PricingProperties.Rate(new BigDecimal("2.50"), new BigDecimal("1.00"),
                    new BigDecimal("0.50"), new BigDecimal("6.00"), 60)),
            null);
    private final FareCalculator calc = new FareCalculator(props);

    @Test
    void appliesDistanceTimeAndSurge() {
        // ~11.12 km due north (0.1 degree of latitude), 60 km/h -> 12 min (ceil of 11.12)
        FareCalculator.Fare fare = calc.calculate(VehicleType.CAR, 0.0, 0.0, 0.1, 0.0, 1.5);
        assertThat(fare.distanceKm()).isEqualTo(11.12);
        assertThat(fare.durationMinutes()).isEqualTo(12);
        // 2.50 + 11.119... + 6.00 = 19.62
        assertThat(fare.baseFare()).isEqualByComparingTo("19.62");
        assertThat(fare.totalFare()).isEqualByComparingTo("29.43");
    }

    @Test
    void shortTripsPayTheMinimumFare() {
        FareCalculator.Fare fare = calc.calculate(VehicleType.CAR, 0.0, 0.0, 0.001, 0.0, 1.0);
        assertThat(fare.baseFare()).isEqualByComparingTo("6.00");
    }
}
