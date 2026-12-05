package com.rideshare.location.domain;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Which drivers may be on the platform. Normally only registered partners: people who signed up in the Partner app
 * with a verified mobile number, whose id is "partner-<mobile>". Demo drivers (the fleet simulator's "sim-*" drivers,
 * the walkthrough script's test drivers) are allowed only in demo mode: location.demo-drivers=true (DEMO_DRIVERS=true).
 */
@Component
public class RegisteredDrivers {

    public static final String PARTNER_PREFIX = "partner-";

    private final boolean demoDrivers;

    public RegisteredDrivers(@Value("${location.demo-drivers:false}") boolean demoDrivers) {
        this.demoDrivers = demoDrivers;
    }

    public boolean demoMode() {
        return demoDrivers;
    }

    public static boolean isPartner(String driverId) {
        return driverId != null && driverId.startsWith(PARTNER_PREFIX);
    }

    /** May this driver be listed, matched and go online? */
    public boolean allowed(String driverId) {
        return demoDrivers || isPartner(driverId);
    }
}
