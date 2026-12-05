package com.rideshare.common.security;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.Set;
import java.util.stream.Collectors;

/**
 * The authenticated caller of the current request, and the ownership rules the controllers apply:
 * a traveller acts only as themselves, a driver only as themselves, the simulator only for "sim-" drivers.
 */
public record Caller(String subject, Set<String> roles) {

    public static Caller current() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated()) {
            throw new AccessDeniedException("Sign in first");
        }
        Set<String> roles = auth.getAuthorities().stream().map(GrantedAuthority::getAuthority)
                .filter(a -> a.startsWith("ROLE_")).map(a -> a.substring(5)).collect(Collectors.toSet());
        return new Caller(auth.getName(), roles);
    }

    public boolean has(String role) {
        return roles.contains(role);
    }

    public boolean isAdmin() {
        return has(Roles.ADMIN);
    }

    public boolean isRider(String riderId) {
        return has(Roles.RIDER) && subject.equals(riderId);
    }

    /** May this caller act for driver `driverId` (ping, accept, start, end a ride)? */
    public boolean mayActAsDriver(String driverId) {
        if (driverId == null) return false;
        return (has(Roles.DRIVER) && subject.equals(driverId))
                || isAdmin()
                || (has(Roles.SIMULATOR) && driverId.startsWith("sim-"));
    }

    public void requireDriver(String driverId) {
        if (!mayActAsDriver(driverId)) {
            throw new AccessDeniedException("You can only do this for your own account");
        }
    }

    public void require(boolean allowed) {
        if (!allowed) {
            throw new AccessDeniedException("You don't have access to this");
        }
    }
}
