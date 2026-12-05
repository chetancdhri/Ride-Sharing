package com.rideshare.pricing.domain;

import com.rideshare.pricing.config.PricingProperties;
import com.rideshare.proto.location.VehicleType;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class FareCalculatorTest {

    private final PricingProperties props = new PricingProperties("INR", Duration.ofMinutes(2), 1.0,
            Map.of(VehicleType.AUTO, new PricingProperties.Rate(new BigDecimal("30"), new BigDecimal("15"),
                    new BigDecimal("1.5"), new BigDecimal("40"), 20)),
            null);
    private final FareCalculator calc = new FareCalculator(props);

    @Test
    void appliesDistanceTimeAndSurgeInWholeRupees() {
        // ~5.56 km due north (0.05 degree of latitude) at 20 km/h -> 17 min (ceil of 16.7)
        FareCalculator.Fare fare = calc.calculate(VehicleType.AUTO, 12.90, 77.60, 12.95, 77.60, 1.5);
        assertThat(fare.distanceKm()).isEqualTo(5.56);
        assertThat(fare.durationMinutes()).isEqualTo(17);
        // 30 + 15 * 5.5597 + 1.5 * 17 = 138.90 -> Rs 139
        assertThat(fare.baseFare()).isEqualByComparingTo("139");
        // 138.90 * 1.5 = 208.34 -> Rs 208
        assertThat(fare.totalFare()).isEqualByComparingTo("208");
        assertThat(fare.totalFare().scale()).isZero();
    }

    @Test
    void shortTripsPayTheMinimumFare() {
        FareCalculator.Fare fare = calc.calculate(VehicleType.AUTO, 12.90, 77.60, 12.901, 77.60, 1.0);
        assertThat(fare.baseFare()).isEqualByComparingTo("40");
    }

    @Test
    void unknownVehicleTypeIsRejected() {
        org.assertj.core.api.Assertions.assertThatThrownBy(
                () -> calc.calculate(VehicleType.SEDAN, 12.90, 77.60, 12.95, 77.60, 1.0))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
