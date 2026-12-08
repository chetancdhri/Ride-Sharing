package com.rideshare.trip.privacy;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class LegalPropertiesTest {

    @Test
    void productionNeedsOperatorAddressAndGrievanceEmail() {
        assertThat(new LegalProperties(null, null, null, null, null, null, null, 0).complete()).isFalse();
        assertThat(new LegalProperties("Safar Mobility Pvt Ltd", "12 MG Road, Pune", null, "A. Rao", "not-an-email",
                null, null, 0).complete()).isFalse();
        var ok = new LegalProperties("Safar Mobility Pvt Ltd", "12 MG Road, Pune", "help@safar.in", "A. Rao",
                "grievance@safar.in", null, "Pune", 0);
        assertThat(ok.complete()).isTrue();
        assertThat(ok.retentionDays()).isEqualTo(90);
    }
}
