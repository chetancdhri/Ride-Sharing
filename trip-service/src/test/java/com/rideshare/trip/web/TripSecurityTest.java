package com.rideshare.trip.web;

import com.rideshare.common.security.PlatformSecurity;
import com.rideshare.common.security.Tokens;
import com.rideshare.trip.SecurityConfig;
import com.rideshare.trip.domain.FareQuote;
import com.rideshare.trip.domain.GeoPoint;
import com.rideshare.trip.domain.PaymentMethod;
import com.rideshare.trip.domain.Trip;
import com.rideshare.trip.domain.TripService;
import com.rideshare.trip.domain.TripStatus;
import com.rideshare.proto.location.VehicleType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Real tokens through the real filter chain: who may see and do what with a ride. */
@WebMvcTest(TripController.class)
@TestPropertySource(properties = "security.jwt.secret=test-secret-test-secret-test-secret-0123")
class TripSecurityTest {

    /** Just the web layer and the real security setup (the full app would also start Kafka and Redis). */
    @org.springframework.boot.SpringBootConfiguration
    @org.springframework.boot.autoconfigure.EnableAutoConfiguration
    @Import({TripController.class, SecurityConfig.class, PlatformSecurity.class})
    static class TestApp {
    }

    @Autowired MockMvc mvc;
    @Autowired Tokens tokens;
    @MockBean TripService trips;

    private Trip trip;

    @BeforeEach
    void setUp() {
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        trip = new Trip("t1", "rider-9876543210", VehicleType.AUTO, new GeoPoint(18.52, 73.85), new GeoPoint(18.56, 73.91),
                TripStatus.REQUESTED, new FareQuote(BigDecimal.valueOf(120), "INR", 1.0, 5, 10, false),
                PaymentMethod.CASH, "4821", null, null, null, null, null, now, now, 0)
                .assign("partner-9123456789", 4, now);
        when(trips.get("t1")).thenReturn(trip);
    }

    private String bearer(String subject, String role) {
        return "Bearer " + tokens.issue(subject, List.of(role), Duration.ofMinutes(5), Map.of()).token();
    }

    @Test
    void noTokenIs401WithAReason() throws Exception {
        mvc.perform(get("/api/v1/trips/t1"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.detail").value("Please sign in again (missing or expired login token)."));
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", "Bearer not-a-token"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void forgedTokenIsRejected() throws Exception {
        var other = new Tokens(new com.rideshare.common.security.JwtProperties(
                "another-secret-another-secret-0123456", "safar", null, null, null), java.time.Clock.systemUTC());
        String forged = other.issue("rider-9876543210", List.of("RIDER"), Duration.ofMinutes(5), Map.of()).token();
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", "Bearer " + forged)).andExpect(status().isUnauthorized());
    }

    @Test
    void riderSeesOwnRideWithOtpOthersDoNot() throws Exception {
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", bearer("rider-9876543210", "RIDER")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.otp").value("4821"));
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", bearer("rider-9000000000", "RIDER")))
                .andExpect(status().isForbidden());
        // The assigned driver sees the ride but must ask the rider for the OTP.
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", bearer("partner-9123456789", "DRIVER")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.otp").doesNotExist());
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", bearer("partner-9000000001", "DRIVER")))
                .andExpect(status().isForbidden());
    }

    @Test
    void eachSideSeesTheOtherByPseudonymNotMobileNumber() throws Exception {
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", bearer("rider-9876543210", "RIDER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.riderId").value("rider-9876543210"))
                .andExpect(jsonPath("$.driverId").value(org.hamcrest.Matchers.startsWith("p-")));
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", bearer("partner-9123456789", "DRIVER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.driverId").value("partner-9123456789"))
                .andExpect(jsonPath("$.riderId").value(org.hamcrest.Matchers.startsWith("p-")));
        // Operations see the real ids.
        mvc.perform(get("/api/v1/trips/t1").header("Authorization", bearer("admin", "ADMIN")))
                .andExpect(jsonPath("$.riderId").value("rider-9876543210"))
                .andExpect(jsonPath("$.otp").doesNotExist());
    }

    @Test
    void driversActOnlyForThemselves() throws Exception {
        mvc.perform(post("/api/v1/trips/t1/accept").header("Authorization", bearer("partner-9000000001", "DRIVER"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"driverId\":\"partner-9123456789\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/trips/t1/complete").header("Authorization", bearer("partner-9000000001", "DRIVER")))
                .andExpect(status().isForbidden());
        verify(trips, never()).complete(any());
        // A rider can't pretend to be a driver either.
        mvc.perform(post("/api/v1/trips/t1/start").header("Authorization", bearer("rider-9876543210", "RIDER"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"otp\":\"4821\"}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void bookingUsesTheSignedInRiderNotTheBody() throws Exception {
        when(trips.request(eq("rider-9876543210"), any(), any(), any(), any())).thenReturn(trip);
        mvc.perform(post("/api/v1/trips").header("Authorization", bearer("rider-9876543210", "RIDER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"riderId\":\"rider-9000000000\",\"vehicleType\":\"AUTO\","
                                + "\"pickup\":{\"lat\":18.52,\"lon\":73.85},\"dropoff\":{\"lat\":18.56,\"lon\":73.91}}"))
                .andExpect(status().isAccepted());
        verify(trips).request(eq("rider-9876543210"), any(), any(), any(), any());
    }

    @Test
    void ridersCannotListOtherPeoplesRides() throws Exception {
        mvc.perform(get("/api/v1/trips?riderId=rider-9000000000").header("Authorization", bearer("rider-9876543210", "RIDER")))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/trips?active=true").header("Authorization", bearer("rider-9876543210", "RIDER")))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/trips?active=true").header("Authorization", bearer("admin", "ADMIN")))
                .andExpect(status().isOk());
    }

    @Test
    void actuatorDetailsAreAdminOnly() throws Exception {
        mvc.perform(get("/actuator/metrics").header("Authorization", bearer("rider-9876543210", "RIDER")))
                .andExpect(status().isForbidden());
    }
}
