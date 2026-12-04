package com.rideshare.trip.client;

public class PricingUnavailableException extends RuntimeException {
    public PricingUnavailableException(String message) {
        super(message);
    }
}
