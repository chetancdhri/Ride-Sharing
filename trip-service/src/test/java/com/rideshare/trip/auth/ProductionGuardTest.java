package com.rideshare.trip.auth;

import com.rideshare.common.security.JwtProperties;
import com.rideshare.trip.auth.sms.SmsProperties;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ProductionGuardTest {

    private static SmsProperties sms(String provider, String key) {
        return new SmsProperties(provider, null, null, null, null, key, null, null, null, null, null, null, null);
    }

    private static final JwtProperties GOOD_JWT = new JwtProperties("x".repeat(48), null, null, null, null);

    @Test
    void demoSettingsAreFineOutsideProduction() {
        assertThat(ProductionGuard.problems("development", new AuthProperties(true, "", null, 0, 0), sms("none", null),
                new JwtProperties(ProductionGuard.KNOWN_SECRETS.get(0), null, null, null, null))).isEmpty();
    }

    @Test
    void productionRefusesDemoOnlySettings() {
        assertThat(ProductionGuard.problems("production", new AuthProperties(true, "safar-admin", null, 0, 0), sms("none", null),
                new JwtProperties(ProductionGuard.KNOWN_SECRETS.get(0), null, null, null, null)))
                .hasSize(4).anyMatch(p -> p.startsWith("AUTH_DEV_OTP")).anyMatch(p -> p.startsWith("set SMS_PROVIDER"))
                .anyMatch(p -> p.startsWith("ADMIN_PASSWORD")).anyMatch(p -> p.startsWith("JWT_SECRET"));
        assertThat(ProductionGuard.problems("production", new AuthProperties(false, "a-long-admin-pass", null, 0, 0),
                sms("fast2sms", ""), GOOD_JWT)).containsExactly("SMS_PROVIDER=fast2sms needs FAST2SMS_API_KEY");
    }

    @Test
    void productionStartsWhenEverythingIsSet() {
        assertThat(ProductionGuard.problems("production", new AuthProperties(false, "a-long-admin-pass", null, 0, 0),
                sms("fast2sms", "key"), GOOD_JWT)).isEmpty();
    }
}
