package com.rideshare.trip.domain;

/** The driver answered an offer that is no longer theirs (expired, taken back, or the rider cancelled). */
public class OfferNotAvailableException extends RuntimeException {
    public OfferNotAvailableException(String message) {
        super(message);
    }
}
