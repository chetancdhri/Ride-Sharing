package com.rideshare.trip.domain;

/** Why a trip ended without a ride; stored in {@link Trip#failureReason()}. */
public enum CancelReason {
    RIDER_CANCELLED,
    RIDER_NO_SHOW,
    MATCH_TIMEOUT,
    /** Cancelled by Safar support from the admin console. */
    SUPPORT_CANCELLED
}
