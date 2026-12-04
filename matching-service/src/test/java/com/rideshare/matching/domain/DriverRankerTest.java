package com.rideshare.matching.domain;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class DriverRankerTest {

    private final DriverRanker ranker = new DriverRanker(1.0);

    @Test
    void closerDriverWinsAtEqualRating() {
        var near = new Candidate("near", 0, 0, 0.5, 4.8);
        var far = new Candidate("far", 0, 0, 2.0, 4.8);
        assertThat(ranker.rank(List.of(far, near))).extracting(Candidate::driverId).containsExactly("near", "far");
    }

    @Test
    void muchBetterRatingCanBeatSlightlyCloserDriver() {
        var closeButPoor = new Candidate("poor", 0, 0, 1.0, 3.5);  // cost 1.0 + 1.5 = 2.5
        var fartherButGreat = new Candidate("great", 0, 0, 1.8, 5.0); // cost 1.8
        assertThat(ranker.rank(List.of(closeButPoor, fartherButGreat)).getFirst().driverId()).isEqualTo("great");
    }

    @Test
    void tiesBreakDeterministicallyById() {
        var b = new Candidate("b", 0, 0, 1.0, 5.0);
        var a = new Candidate("a", 0, 0, 1.0, 5.0);
        assertThat(ranker.rank(List.of(b, a))).extracting(Candidate::driverId).containsExactly("a", "b");
    }
}
