package com.rideshare.pricing.domain;

import com.rideshare.pricing.config.PricingProperties;
import org.junit.jupiter.api.Test;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

class SurgeCalculatorTest {

    private final SurgeCalculator calc = new SurgeCalculator(new PricingProperties.Surge(
            5, Duration.ofMinutes(5), Duration.ofMinutes(2), 3, 0.5, 3.0, 0.5));

    @Test
    void noSurgeWhenSupplyCoversDemand() {
        assertThat(calc.raw(10, 10)).isEqualTo(1.0);
        assertThat(calc.raw(5, 20)).isEqualTo(1.0);
    }

    @Test
    void noSurgeOnTooFewRequests() {
        assertThat(calc.raw(2, 0)).isEqualTo(1.0);
    }

    @Test
    void surgeGrowsWithDemandSupplyRatio() {
        assertThat(calc.raw(20, 10)).isCloseTo(1.5, within(1e-9)); // ratio 2
        assertThat(calc.raw(30, 10)).isCloseTo(2.0, within(1e-9)); // ratio 3
    }

    @Test
    void zeroSupplyIsTreatedAsOneDriverAndCapped() {
        assertThat(calc.raw(4, 0)).isCloseTo(2.5, within(1e-9));
        assertThat(calc.raw(100, 0)).isEqualTo(3.0);
    }

    @Test
    void smoothingMovesHalfwayAndRoundsToOneDecimal() {
        // raw = 3.0 (capped), previous 1.0 -> 2.0
        assertThat(calc.next(1.0, 100, 1)).isEqualTo(2.0);
        // then 2.0 -> 2.5 -> 2.8 (2.75 rounds up) -> converges on the cap
        assertThat(calc.next(2.0, 100, 1)).isEqualTo(2.5);
        assertThat(calc.next(2.5, 100, 1)).isEqualTo(2.8);
    }

    @Test
    void decaysBackToOneWhenDemandDisappears() {
        double m = 3.0;
        for (int i = 0; i < 10; i++) {
            m = calc.next(m, 0, 10);
        }
        assertThat(m).isEqualTo(1.0);
    }
}
