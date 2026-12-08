package com.rideshare.trip.web;

import com.rideshare.common.security.Caller;
import com.rideshare.common.security.Roles;
import com.rideshare.proto.location.VehicleType;
import com.rideshare.trip.domain.GeoPoint;
import com.rideshare.trip.domain.IllegalTransitionException;
import com.rideshare.trip.domain.Trip;
import com.rideshare.trip.domain.TripService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.HttpClientErrorException;

import java.net.URI;
import java.util.NoSuchElementException;

@RestController
@RequestMapping("/api/v1/trips")
public class TripController {

    private final TripService tripService;
    private final com.rideshare.common.security.Pseudonyms pseudonyms;
    private final org.springframework.beans.factory.ObjectProvider<com.rideshare.common.security.AuditLog> audit;

    public TripController(TripService tripService, com.rideshare.common.security.Pseudonyms pseudonyms,
                          org.springframework.beans.factory.ObjectProvider<com.rideshare.common.security.AuditLog> audit) {
        this.tripService = tripService;
        this.pseudonyms = pseudonyms;
        this.audit = audit;
    }

    /**
     * What the caller may see of a trip. Ids contain mobile numbers, so each side sees the other by pseudonym:
     * the rider sees their partner as p-..., the partner sees their rider as p-.... Only the rider sees the ride
     * PIN. Operations and the simulator see real ids (no PIN).
     */
    private Trip view(Trip t, Caller c) {
        if (c.isRider(t.riderId())) {
            return t.withIds(r -> r, pseudonyms::of);
        }
        if (c.isAdmin() || c.has(Roles.SIMULATOR)) {
            return t.forDriver();
        }
        return t.forDriver().withIds(pseudonyms::of, d -> c.mayActAsDriver(d) ? d : pseudonyms.of(d));
    }

    private java.util.List<Trip> views(java.util.List<Trip> trips, Caller c) {
        return trips.stream().map(t -> view(t, c)).toList();
    }

    private void audit(Caller c, String action, String tripId) {
        var a = audit.getIfAvailable();
        if (a != null && c.isAdmin()) a.record(c.subject(), action, tripId, null);
    }

    /**
     * @param vehicleType   BIKE, AUTO, CAB (Mini) or SEDAN (Prime); defaults to AUTO
     * @param paymentMethod CASH or UPI; defaults to CASH
     */
    /** riderId is taken from the login token; only an admin (load tests) may book for another id. */
    public record TripRequest(String riderId, VehicleType vehicleType,
                              @NotNull @Valid GeoPoint pickup, @NotNull @Valid GeoPoint dropoff,
                              com.rideshare.trip.domain.PaymentMethod paymentMethod) {
    }

    public record StartRequest(String otp) {
    }

    /** No body (or no driverId): the rider cancels. With driverId: that driver reports a rider no-show. */
    public record CancelRequest(String driverId) {
    }

    /** driverId defaults to the signed-in driver. */
    public record DriverRequest(String driverId) {
    }

    public record RatingRequest(@jakarta.validation.constraints.Min(1) @jakarta.validation.constraints.Max(5) int stars) {
    }

    /** 202: the trip is accepted; matching happens asynchronously, poll GET (or push via websocket). */
    @PostMapping
    public ResponseEntity<Trip> request(@Valid @RequestBody TripRequest body) {
        Caller c = Caller.current();
        String riderId;
        if (c.has(Roles.RIDER)) {
            riderId = c.subject();
        } else {
            c.require(c.isAdmin() && body.riderId() != null && !body.riderId().isBlank());
            riderId = body.riderId();
        }
        Trip trip = tripService.request(riderId, body.vehicleType(), body.pickup(), body.dropoff(),
                body.paymentMethod());
        return ResponseEntity.accepted().location(URI.create("/api/v1/trips/" + trip.id())).body(view(trip, c));
    }

    @GetMapping
    public java.util.List<Trip> search(@RequestParam(required = false) String riderId,
                                       @RequestParam(required = false) String driverId,
                                       @RequestParam(required = false) String offeredTo,
                                       @RequestParam(required = false) Boolean active,
                                       @RequestParam(defaultValue = "50") int limit) {
        Caller c = Caller.current();
        if (offeredTo != null) {
            c.requireDriver(offeredTo);
            return views(tripService.offersFor(offeredTo), c);
        }
        if (riderId != null) {
            // Travellers see their own rides, with the OTP of the active one.
            c.require(c.isRider(riderId) || c.isAdmin());
            return views(tripService.search(riderId, driverId, active, limit), c);
        }
        if (driverId != null) {
            c.requireDriver(driverId);
        } else {
            // All rides: operations (admin console) and the simulator's dispatcher view.
            c.require(c.isAdmin() || c.has(Roles.SIMULATOR));
        }
        // Never hand drivers or ops the OTP the driver is supposed to ask the rider for.
        return views(tripService.search(null, driverId, active, limit), c);
    }

    @GetMapping("/{id}")
    public Trip get(@PathVariable String id) {
        Trip trip = tripService.get(id);
        Caller c = Caller.current();
        if (c.isRider(trip.riderId())) {
            return view(trip, c);
        }
        // Demo: the simulator plays the rider reading out the OTP to its own simulated driver.
        if (c.has(Roles.SIMULATOR) && trip.driverId() != null && trip.driverId().startsWith("sim-")) {
            return trip;
        }
        boolean offeredToCaller = trip.offer() != null && c.mayActAsDriver(trip.offer().driverId());
        c.require(c.isAdmin() || c.mayActAsDriver(trip.driverId()) || offeredToCaller);
        return view(trip, c);
    }

    @PostMapping("/{id}/start")
    public Trip start(@PathVariable String id, @RequestBody(required = false) StartRequest body) {
        Caller c = Caller.current();
        c.requireDriver(tripService.get(id).driverId());
        return view(tripService.start(id, body == null ? null : body.otp()), c);
    }

    @PostMapping("/{id}/complete")
    public Trip complete(@PathVariable String id) {
        Caller c = Caller.current();
        c.requireDriver(tripService.get(id).driverId());
        Trip done = tripService.complete(id);
        audit(c, "ride.complete", id);
        return view(done, c);
    }

    @PostMapping("/{id}/cancel")
    public Trip cancel(@PathVariable String id, @RequestBody(required = false) CancelRequest body) {
        Caller c = Caller.current();
        if (body != null && body.driverId() != null) {
            c.requireDriver(body.driverId());
            return view(tripService.cancelByDriver(id, body.driverId()), c);
        }
        boolean rider = c.isRider(tripService.get(id).riderId());
        c.require(rider || c.isAdmin());
        if (rider) return view(tripService.cancel(id), c);
        Trip cancelled = tripService.cancel(id, com.rideshare.trip.domain.CancelReason.SUPPORT_CANCELLED);
        audit(c, "ride.support-cancel", id);
        return view(cancelled, c);
    }

    /** The driver the trip is offered to takes it. 409 if the offer expired or went to someone else. */
    @PostMapping("/{id}/accept")
    public Trip accept(@PathVariable String id, @RequestBody(required = false) DriverRequest body) {
        String driverId = driverOf(body);
        return view(tripService.accept(id, driverId), Caller.current());
    }

    @PostMapping("/{id}/decline")
    public Trip decline(@PathVariable String id, @RequestBody(required = false) DriverRequest body) {
        String driverId = driverOf(body);
        return view(tripService.decline(id, driverId), Caller.current());
    }

    private static String driverOf(DriverRequest body) {
        Caller c = Caller.current();
        String driverId = body == null || body.driverId() == null || body.driverId().isBlank() ? c.subject() : body.driverId();
        c.requireDriver(driverId);
        return driverId;
    }

    @ExceptionHandler(com.rideshare.trip.domain.OfferNotAvailableException.class)
    public ProblemDetail offerGone(com.rideshare.trip.domain.OfferNotAvailableException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
    }

    @PostMapping("/{id}/rating")
    public Trip rate(@PathVariable String id, @Valid @RequestBody RatingRequest body) {
        Caller c = Caller.current();
        c.require(c.isRider(tripService.get(id).riderId()));
        return view(tripService.rate(id, body.stars()), c);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ProblemDetail badRequest(IllegalArgumentException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
    }

    @ExceptionHandler(NoSuchElementException.class)
    public ProblemDetail notFound(NoSuchElementException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, e.getMessage());
    }

    @ExceptionHandler(IllegalTransitionException.class)
    public ProblemDetail conflict(IllegalTransitionException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
    }

    @ExceptionHandler(com.rideshare.trip.domain.IncorrectOtpException.class)
    public ProblemDetail wrongOtp(com.rideshare.trip.domain.IncorrectOtpException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.UNPROCESSABLE_ENTITY, e.getMessage());
    }

    @ExceptionHandler(TripService.DispatchUnavailableException.class)
    public ProblemDetail unavailable(TripService.DispatchUnavailableException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.SERVICE_UNAVAILABLE, e.getMessage());
    }

    @ExceptionHandler(HttpClientErrorException.class)
    public ProblemDetail badUpstreamRequest(HttpClientErrorException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Pricing rejected the request");
    }
}
