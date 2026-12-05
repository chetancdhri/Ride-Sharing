package com.rideshare.location.web;

import com.rideshare.common.events.DriverStatus;
import com.rideshare.common.security.Caller;
import com.rideshare.location.domain.LocationService;
import com.rideshare.location.domain.NearbyDriver;
import com.rideshare.proto.location.VehicleType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** Public API used by driver apps (location pings, going online/offline) and ops tooling. */
@RestController
@RequestMapping("/api/v1/drivers")
public class DriverController {

    private final LocationService locationService;
    private final com.rideshare.location.domain.RegisteredDrivers registered;

    public DriverController(LocationService locationService, com.rideshare.location.domain.RegisteredDrivers registered) {
        this.registered = registered;
        this.locationService = locationService;
    }

    public record LocationUpdate(
            @NotNull @DecimalMin("-90") @DecimalMax("90") Double latitude,
            @NotNull @DecimalMin("-180") @DecimalMax("180") Double longitude,
            @NotNull VehicleType vehicleType,
            @DecimalMin("1.0") @DecimalMax("5.0") Double rating,
            @jakarta.validation.constraints.Size(max = 60) String name,
            @jakarta.validation.constraints.Size(max = 20) String vehicleNumber) {
    }

    public record StatusUpdate(@NotNull DriverStatus status) {
    }

    @PutMapping("/{driverId}/location")
    public java.util.Map<String, Object> updateLocation(@PathVariable String driverId,
                                                        @Valid @RequestBody LocationUpdate body) {
        Caller.current().requireDriver(driverId); // a phone can only report its own driver's position
        if (!registered.allowed(driverId)) {
            throw new org.springframework.security.access.AccessDeniedException(
                    "Only registered Safar partners can go online. Sign up in the Partner app.");
        }
        DriverStatus status = locationService.updateLocation(driverId, body.vehicleType(),
                body.latitude(), body.longitude(), body.rating(), body.name(), body.vehicleNumber());
        return java.util.Map.of("driverId", driverId, "status", status);
    }

    @PutMapping("/{driverId}/status")
    public ResponseEntity<Void> updateStatus(@PathVariable String driverId, @Valid @RequestBody StatusUpdate body) {
        Caller.current().requireDriver(driverId);
        return locationService.setStatus(driverId, body.status())
                ? ResponseEntity.noContent().build()
                : ResponseEntity.notFound().build();
    }

    /** Admin: ids of suspended partners. */
    @GetMapping("/suspended")
    public java.util.Set<String> suspended() {
        Caller c = Caller.current();
        c.require(c.isAdmin());
        return locationService.suspendedIds();
    }

    /** Admin: suspend a partner (PUT) or reinstate them (DELETE). */
    @PutMapping("/{driverId}/suspension")
    public ResponseEntity<Void> suspend(@PathVariable String driverId) {
        Caller c = Caller.current();
        c.require(c.isAdmin());
        locationService.suspend(driverId);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{driverId}/suspension")
    public ResponseEntity<Void> reinstate(@PathVariable String driverId) {
        Caller c = Caller.current();
        c.require(c.isAdmin());
        locationService.reinstate(driverId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping
    public List<com.rideshare.location.domain.DriverView> all() {
        return locationService.findAll();
    }

    @GetMapping("/{driverId}")
    public ResponseEntity<com.rideshare.location.domain.DriverView> one(@PathVariable String driverId) {
        return ResponseEntity.of(locationService.find(driverId));
    }

    @GetMapping("/nearby")
    public List<NearbyDriver> nearby(@RequestParam double lat, @RequestParam double lon,
                                     @RequestParam(defaultValue = "3") double radiusKm,
                                     @RequestParam(defaultValue = "AUTO") VehicleType vehicleType,
                                     @RequestParam(defaultValue = "10") int limit) {
        return locationService.findNearby(lat, lon, radiusKm, vehicleType, limit);
    }

    @ExceptionHandler(LocationService.SuspendedException.class)
    public ProblemDetail suspendedPartner(LocationService.SuspendedException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, e.getMessage());
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ProblemDetail badRequest(IllegalArgumentException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
    }
}
