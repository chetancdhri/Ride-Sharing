package com.rideshare.trip.domain;

public class IncorrectOtpException extends RuntimeException {
    public IncorrectOtpException() {
        super("Incorrect OTP. Ask the rider for the 4-digit code shown in their app.");
    }
}
