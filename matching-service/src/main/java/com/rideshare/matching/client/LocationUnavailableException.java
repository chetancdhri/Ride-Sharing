package com.rideshare.matching.client;

public class LocationUnavailableException extends RuntimeException {
    public LocationUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
