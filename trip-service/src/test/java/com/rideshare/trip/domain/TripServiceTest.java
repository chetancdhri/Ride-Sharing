package com.rideshare.trip.domain;

import com.rideshare.common.events.Topics;
import com.rideshare.common.events.TripEndedEvent;
import com.rideshare.common.kafka.EventJson;
import com.rideshare.trip.client.PricingClient;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.kafka.core.KafkaTemplate;

import java.time.Clock;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TripServiceTest {

    @SuppressWarnings("unchecked")
    private final KafkaTemplate<String, String> kafka = mock(KafkaTemplate.class);
    private final TripRepository repo = new InMemoryTripRepository();
    private final TripService service = new TripService(repo, mock(PricingClient.class), kafka, Clock.systemUTC());

    @Test
    void matchArrivingAfterCancellationReleasesTheDriver() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        repo.save(TripTest.requested());
        service.cancel("t1");

        service.onDriverMatched("t1", "d9", 3);

        assertThat(repo.findById("t1").orElseThrow().status()).isEqualTo(TripStatus.CANCELLED);
        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(kafka, org.mockito.Mockito.times(2)).send(eq(Topics.TRIP_ENDED), eq("t1"), payload.capture());
        TripEndedEvent release = EventJson.read(payload.getAllValues().get(1), TripEndedEvent.class);
        assertThat(release.driverId()).isEqualTo("d9");
        assertThat(release.outcome()).isEqualTo(TripEndedEvent.Outcome.CANCELLED);
    }

    @Test
    void supportCancellationIsRecordedAsSuch() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        repo.save(TripTest.requested());

        Trip t = service.cancel("t1", CancelReason.SUPPORT_CANCELLED);

        assertThat(t.status()).isEqualTo(TripStatus.CANCELLED);
        assertThat(t.failureReason()).isEqualTo("SUPPORT_CANCELLED");
    }

    @Test
    void duplicateMatchEventIsIgnored() {
        repo.save(TripTest.requested());
        service.onDriverMatched("t1", "d1", 3);
        long version = repo.findById("t1").orElseThrow().version();

        service.onDriverMatched("t1", "d1", 3);

        assertThat(repo.findById("t1").orElseThrow().version()).isEqualTo(version);
        verify(kafka, never()).send(any(), any(), any());
    }

    @Test
    void searchFiltersByDriverAndActiveState() {
        repo.save(TripTest.requested());
        service.onDriverMatched("t1", "d1", 3);
        assertThat(service.search(null, "d1", true, 10)).extracting(Trip::id).containsExactly("t1");
        assertThat(service.search(null, "d1", false, 10)).isEmpty();
        assertThat(service.search("someone-else", null, null, 10)).isEmpty();
    }

    @Test
    void bookingWithNoMatchAnswerTimesOutAndALateMatchFreesTheDriver() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        var timed = new TripService(repo, mock(PricingClient.class), kafka,
                Clock.fixed(java.time.Instant.parse("2026-01-01T00:05:00Z"), java.time.ZoneOffset.UTC),
                java.time.Duration.ofSeconds(45));
        repo.save(TripTest.requested()); // created 00:00:00, five minutes before "now"

        timed.expireUnmatched();
        Trip t = repo.findById("t1").orElseThrow();
        assertThat(t.status()).isEqualTo(TripStatus.NO_DRIVER_FOUND);
        assertThat(t.failureReason()).isEqualTo("MATCH_TIMEOUT");

        timed.onDriverMatched("t1", "d7", 2);
        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(kafka).send(eq(Topics.TRIP_ENDED), eq("t1"), payload.capture());
        assertThat(EventJson.read(payload.getValue(), TripEndedEvent.class).driverId()).isEqualTo("d7");
    }

    @Test
    void onlyTheAssignedDriverCanReportANoShow() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        repo.save(TripTest.requested());
        service.onDriverMatched("t1", "d1", 3);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.cancelByDriver("t1", "d2"))
                .isInstanceOf(IllegalTransitionException.class);
        Trip cancelled = service.cancelByDriver("t1", "d1");
        assertThat(cancelled.status()).isEqualTo(TripStatus.CANCELLED);
        assertThat(cancelled.failureReason()).isEqualTo("RIDER_NO_SHOW");
    }

    @Test
    void ratingPublishesToTheDriver() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        repo.save(TripTest.requested());
        service.onDriverMatched("t1", "d1", 3);
        service.start("t1", "4821");
        service.complete("t1");

        service.rate("t1", 4);

        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(kafka).send(eq(Topics.TRIP_RATED), eq("d1"), payload.capture());
        assertThat(EventJson.read(payload.getValue(), com.rideshare.common.events.TripRatedEvent.class).stars()).isEqualTo(4);
    }

    private static com.rideshare.common.events.RideOfferedEvent offer(String driver, java.time.Instant expires) {
        return new com.rideshare.common.events.RideOfferedEvent("e1", java.time.Instant.now(), "t1", driver, 1.5, 4, expires, 1);
    }

    @Test
    void acceptingAnOfferAssignsTheDriverAndAnnouncesTheMatch() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        repo.save(TripTest.requested());
        service.onOffered(offer("d1", java.time.Instant.now().plusSeconds(20)));
        assertThat(service.offersFor("d1")).extracting(Trip::id).containsExactly("t1");
        assertThat(service.offersFor("d2")).isEmpty();

        Trip t = service.accept("t1", "d1");

        assertThat(t.status()).isEqualTo(TripStatus.DRIVER_ASSIGNED);
        assertThat(t.pickupEtaMinutes()).isEqualTo(4);
        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(kafka).send(eq(Topics.RIDE_MATCHED), eq("t1"), payload.capture());
        assertThat(EventJson.read(payload.getValue(), com.rideshare.common.events.RideMatchedEvent.class).driverId()).isEqualTo("d1");
    }

    @Test
    void declineAndExpiryHandTheTripBackToMatching() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        repo.save(TripTest.requested());
        service.onOffered(offer("d1", java.time.Instant.now().plusSeconds(20)));
        service.decline("t1", "d1");
        service.onOffered(offer("d2", java.time.Instant.now().minusSeconds(1))); // already expired
        service.expireOffers();

        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(kafka, org.mockito.Mockito.times(2)).send(eq(Topics.OFFER_DECLINED), eq("t1"), payload.capture());
        var reasons = payload.getAllValues().stream()
                .map(p -> EventJson.read(p, com.rideshare.common.events.OfferDeclinedEvent.class))
                .map(e -> e.driverId() + ":" + e.reason()).toList();
        assertThat(reasons).containsExactly("d1:DECLINED", "d2:EXPIRED");
        assertThat(repo.findById("t1").orElseThrow().status()).isEqualTo(TripStatus.REQUESTED);
    }

    @Test
    void cancellingWhileOfferedFreesTheOfferedDriver() {
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(new CompletableFuture<>());
        repo.save(TripTest.requested());
        service.onOffered(offer("d1", java.time.Instant.now().plusSeconds(20)));

        service.cancel("t1");

        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(kafka).send(eq(Topics.TRIP_ENDED), eq("t1"), payload.capture());
        assertThat(EventJson.read(payload.getValue(), TripEndedEvent.class).driverId()).isEqualTo("d1");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.accept("t1", "d1"))
                .isInstanceOf(OfferNotAvailableException.class);
    }
}
