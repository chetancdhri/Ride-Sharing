package com.rideshare.trip.domain;

public class IllegalTransitionException extends RuntimeException {
    public IllegalTransitionException(String tripId, TripStatus from, TripStatus to) {
        super("Trip " + tripId + " cannot go from " + from + " to " + to);
    }

    public IllegalTransitionException(String message) {
        super(message);
    }
}
