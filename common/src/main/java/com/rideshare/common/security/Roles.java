package com.rideshare.common.security;

/** Who a token belongs to. */
public final class Roles {
    /** A traveller, subject "rider-<phone>". */
    public static final String RIDER = "RIDER";
    /** A driver partner, subject "partner-<phone>". */
    public static final String DRIVER = "DRIVER";
    /** Operations staff (the admin console). */
    public static final String ADMIN = "ADMIN";
    /** Another Safar service calling this one. */
    public static final String SERVICE = "SERVICE";
    /** The demo fleet simulator: may act for drivers whose id starts with "sim-". */
    public static final String SIMULATOR = "SIMULATOR";

    private Roles() {
    }
}
