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

    public TripController(TripService tripService) {
        this.tripService = tripService;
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
        return ResponseEntity.accepted().location(URI.create("/api/v1/trips/" + trip.id())).body(trip);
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
            return tripService.offersFor(offeredTo).stream().map(Trip::forDriver).toList();
        }
        if (riderId != null) {
            // Travellers see their own rides, with the OTP of the active one.
            c.require(c.isRider(riderId) || c.isAdmin());
            var trips = tripService.search(riderId, driverId, active, limit);
            return c.isRider(riderId) ? trips : trips.stream().map(Trip::forDriver).toList();
        }
        if (driverId != null) {
            c.requireDriver(driverId);
        } else {
            // All rides: operations (admin console) and the simulator's dispatcher view.
            c.require(c.isAdmin() || c.has(Roles.SIMULATOR));
        }
        // Never hand drivers or ops the OTP the driver is supposed to ask the rider for.
        return tripService.search(null, driverId, active, limit).stream().map(Trip::forDriver).toList();
    }

    @GetMapping("/{id}")
    public Trip get(@PathVariable String id) {
        Trip trip = tripService.get(id);
        Caller c = Caller.current();
        if (c.isRider(trip.riderId())) {
            return trip;
        }
        // Demo: the simulator plays the rider reading out the OTP to its own simulated driver.
        if (c.has(Roles.SIMULATOR) && trip.driverId() != null && trip.driverId().startsWith("sim-")) {
            return trip;
        }
        boolean offeredToCaller = trip.offer() != null && c.mayActAsDriver(trip.offer().driverId());
        c.require(c.isAdmin() || c.mayActAsDriver(trip.driverId()) || offeredToCaller);
        return trip.forDriver();
    }

    @PostMapping("/{id}/start")
    public Trip start(@PathVariable String id, @RequestBody(required = false) StartRequest body) {
        Caller.current().requireDriver(tripService.get(id).driverId());
        return tripService.start(id, body == null ? null : body.otp()).forDriver();
    }

    @PostMapping("/{id}/complete")
    public Trip complete(@PathVariable String id) {
        Caller.current().requireDriver(tripService.get(id).driverId());
        return tripService.complete(id).forDriver();
    }

    @PostMapping("/{id}/cancel")
    public Trip cancel(@PathVariable String id, @RequestBody(required = false) CancelRequest body) {
        Caller c = Caller.current();
        if (body != null && body.driverId() != null) {
            c.requireDriver(body.driverId());
            return tripService.cancelByDriver(id, body.driverId()).forDriver();
        }
        boolean rider = c.isRider(tripService.get(id).riderId());
        c.require(rider || c.isAdmin());
        return rider ? tripService.cancel(id)
                : tripService.cancel(id, com.rideshare.trip.domain.CancelReason.SUPPORT_CANCELLED).forDriver();
    }

    /** The driver the trip is offered to takes it. 409 if the offer expired or went to someone else. */
    @PostMapping("/{id}/accept")
    public Trip accept(@PathVariable String id, @RequestBody(required = false) DriverRequest body) {
        String driverId = driverOf(body);
        return tripService.accept(id, driverId).forDriver();
    }

    @PostMapping("/{id}/decline")
    public Trip decline(@PathVariable String id, @RequestBody(required = false) DriverRequest body) {
        String driverId = driverOf(body);
        return tripService.decline(id, driverId).forDriver();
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
        Caller.current().require(Caller.current().isRider(tripService.get(id).riderId()));
        return tripService.rate(id, body.stars());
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
