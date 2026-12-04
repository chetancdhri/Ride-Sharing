package com.rideshare.matching.domain;

public record Candidate(String driverId, double latitude, double longitude, double distanceKm, double rating) {
}
