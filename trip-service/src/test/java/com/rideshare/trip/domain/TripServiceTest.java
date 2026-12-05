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
    private final TripRepository repo = new TripRepository();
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
}
