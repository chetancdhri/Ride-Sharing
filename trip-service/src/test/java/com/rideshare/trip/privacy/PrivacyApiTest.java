package com.rideshare.trip.privacy;

import com.rideshare.common.security.PlatformSecurity;
import com.rideshare.common.security.Tokens;
import com.rideshare.trip.SecurityConfig;
import com.rideshare.trip.auth.AuthController;
import com.rideshare.trip.auth.AuthService;
import com.rideshare.trip.domain.TripService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Consent at sign-up, sign-out, the data download, account deletion and the audit log, through real security. */
@WebMvcTest
@TestPropertySource(properties = {"security.jwt.secret=test-secret-test-secret-test-secret-0123",
        "spring.data.redis.database=12", "legal.operator=Test Mobility Pvt Ltd", "legal.grievance-email=g@test.in"})
class PrivacyApiTest {

    @org.springframework.boot.SpringBootConfiguration
    @org.springframework.boot.autoconfigure.EnableAutoConfiguration
    @EnableConfigurationProperties(LegalProperties.class)
    @org.springframework.boot.autoconfigure.ImportAutoConfiguration(
            org.springframework.boot.autoconfigure.data.redis.RedisAutoConfiguration.class)
    @Import({AuthController.class, AccountController.class, AdminController.class, LegalController.class,
            ConsentStore.class, SecurityConfig.class, PlatformSecurity.class})
    static class TestApp {
    }

    @Autowired MockMvc mvc;
    @Autowired Tokens tokens;
    @Autowired StringRedisTemplate redis;
    @MockBean AuthService auth;
    @MockBean TripService trips;

    @BeforeEach
    void setUp() {
        try {
            redis.getConnectionFactory().getConnection().serverCommands().flushDb();
        } catch (Exception e) {
            assumeTrue(false, "Redis not reachable, skipping: " + e.getMessage());
        }
    }

    private String token(String subject, String role) {
        return tokens.issue(subject, List.of(role), Duration.ofMinutes(5), Map.of("phone", "9876543210")).token();
    }

    @Test
    void signUpNeedsAcceptedTermsAndRecordsConsent() throws Exception {
        when(auth.verify(any(), any(), any(), any())).thenAnswer(i -> tokens.issue("rider-9876543210", List.of("RIDER"),
                Duration.ofMinutes(5), Map.of()));
        String body = "{\"phone\":\"9876543210\",\"role\":\"RIDER\",\"otp\":\"123456\"%s}";
        mvc.perform(post("/api/v1/auth/verify").contentType(MediaType.APPLICATION_JSON).content(body.formatted("")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("Privacy Policy")));
        assertThat(redis.hasKey("consent:rider-9876543210")).isFalse();
        mvc.perform(post("/api/v1/auth/verify").contentType(MediaType.APPLICATION_JSON)
                        .content(body.formatted(",\"acceptTerms\":true")))
                .andExpect(status().isOk());
        assertThat(redis.opsForHash().get("consent:rider-9876543210", "policyVersion"))
                .isEqualTo(LegalProperties.POLICY_VERSION);
    }

    @Test
    void signingOutStopsThatTokenOnly() throws Exception {
        String a = token("rider-9876543210", "RIDER");
        String b = token("rider-9876543210", "RIDER");
        mvc.perform(get("/api/v1/me/data").header("Authorization", "Bearer " + a)).andExpect(status().isOk());
        mvc.perform(post("/api/v1/auth/logout").header("Authorization", "Bearer " + a)).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/me/data").header("Authorization", "Bearer " + a)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/me/data").header("Authorization", "Bearer " + b)).andExpect(status().isOk());
    }

    @Test
    void dataDownloadHasTheAccountAndRides() throws Exception {
        java.time.Instant now = java.time.Instant.now();
        when(trips.search(eq("rider-9876543210"), any(), any(), org.mockito.ArgumentMatchers.anyInt())).thenReturn(List.of(
                new com.rideshare.trip.domain.Trip("t1", "rider-9876543210", com.rideshare.proto.location.VehicleType.AUTO,
                        new com.rideshare.trip.domain.GeoPoint(18.5, 73.8), new com.rideshare.trip.domain.GeoPoint(18.6, 73.9),
                        com.rideshare.trip.domain.TripStatus.COMPLETED, null, com.rideshare.trip.domain.PaymentMethod.CASH,
                        "1234", "partner-9123456789", 3, null, null, null, now, now, 3)));
        mvc.perform(get("/api/v1/me/data").header("Authorization", "Bearer " + token("rider-9876543210", "RIDER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.account.id").value("rider-9876543210"))
                .andExpect(jsonPath("$.account.mobile").value("9876543210"))
                .andExpect(jsonPath("$.operator").value("Test Mobility Pvt Ltd"))
                .andExpect(jsonPath("$.rides[0].id").value("t1"))
                // The partner is shown by pseudonym, never by the id holding their mobile number.
                .andExpect(jsonPath("$.rides[0].driverId").value(org.hamcrest.Matchers.startsWith("p-")));
        // Admin and service logins have no personal account here.
        mvc.perform(get("/api/v1/me/data").header("Authorization", "Bearer " + token("admin", "ADMIN")))
                .andExpect(status().isForbidden());
    }

    @Test
    void deletingTheAccountAnonymisesRidesSignsOutEverywhereAndIsAudited() throws Exception {
        String t = token("rider-9876543210", "RIDER");
        redis.opsForHash().put("consent:rider-9876543210", "policyVersion", "x");
        when(trips.forgetRider("rider-9876543210")).thenReturn(3);
        Thread.sleep(1100); // tokens issued in an earlier second than the deletion
        mvc.perform(delete("/api/v1/me").header("Authorization", "Bearer " + t)).andExpect(status().isNoContent());
        verify(trips).forgetRider(eq("rider-9876543210"));
        assertThat(redis.hasKey("consent:rider-9876543210")).isFalse();
        mvc.perform(get("/api/v1/me/data").header("Authorization", "Bearer " + t)).andExpect(status().isUnauthorized());

        mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer " + token("rider-1111111111", "RIDER")))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/admin/audit").header("Authorization", "Bearer " + token("admin", "ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].action").value("account.delete"))
                .andExpect(jsonPath("$[0].actor").value(org.hamcrest.Matchers.startsWith("p-")))
                .andExpect(jsonPath("$[0].detail").value("3 rides anonymised"));
    }

    @Test
    void legalDetailsArePublic() throws Exception {
        mvc.perform(get("/api/v1/legal"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.operator").value("Test Mobility Pvt Ltd"))
                .andExpect(jsonPath("$.grievanceEmail").value("g@test.in"))
                .andExpect(jsonPath("$.retentionDays").value(90));
    }
}
