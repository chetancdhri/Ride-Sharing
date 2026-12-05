package com.rideshare.trip.web;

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
    public record TripRequest(@NotBlank String riderId, VehicleType vehicleType,
                              @NotNull @Valid GeoPoint pickup, @NotNull @Valid GeoPoint dropoff,
                              com.rideshare.trip.domain.PaymentMethod paymentMethod) {
    }

    public record StartRequest(String otp) {
    }

    /** No body (or no driverId): the rider cancels. With driverId: that driver reports a rider no-show. */
    public record CancelRequest(String driverId) {
    }

    public record DriverRequest(@NotBlank String driverId) {
    }

    public record RatingRequest(@jakarta.validation.constraints.Min(1) @jakarta.validation.constraints.Max(5) int stars) {
    }

    /** 202: the trip is accepted; matching happens asynchronously, poll GET (or push via websocket). */
    @PostMapping
    public ResponseEntity<Trip> request(@Valid @RequestBody TripRequest body) {
        Trip trip = tripService.request(body.riderId(), body.vehicleType(), body.pickup(), body.dropoff(),
                body.paymentMethod());
        return ResponseEntity.accepted().location(URI.create("/api/v1/trips/" + trip.id())).body(trip);
    }

    @GetMapping
    public java.util.List<Trip> search(@RequestParam(required = false) String riderId,
                                       @RequestParam(required = false) String driverId,
                                       @RequestParam(required = false) String offeredTo,
                                       @RequestParam(required = false) Boolean active,
                                       @RequestParam(defaultValue = "50") int limit) {
        if (offeredTo != null) {
            return tripService.offersFor(offeredTo).stream().map(Trip::forDriver).toList();
        }
        var trips = tripService.search(riderId, driverId, active, limit);
        // Driver app queries by driverId: never hand it the OTP it is supposed to ask the rider for.
        return driverId != null ? trips.stream().map(Trip::forDriver).toList() : trips;
    }

    @GetMapping("/{id}")
    public Trip get(@PathVariable String id) {
        return tripService.get(id);
    }

    @PostMapping("/{id}/start")
    public Trip start(@PathVariable String id, @RequestBody(required = false) StartRequest body) {
        return tripService.start(id, body == null ? null : body.otp()).forDriver();
    }

    @PostMapping("/{id}/complete")
    public Trip complete(@PathVariable String id) {
        return tripService.complete(id);
    }

    @PostMapping("/{id}/cancel")
    public Trip cancel(@PathVariable String id, @RequestBody(required = false) CancelRequest body) {
        if (body != null && body.driverId() != null) {
            return tripService.cancelByDriver(id, body.driverId()).forDriver();
        }
        return tripService.cancel(id);
    }

    /** The driver the trip is offered to takes it. 409 if the offer expired or went to someone else. */
    @PostMapping("/{id}/accept")
    public Trip accept(@PathVariable String id, @Valid @RequestBody DriverRequest body) {
        return tripService.accept(id, body.driverId()).forDriver();
    }

    @PostMapping("/{id}/decline")
    public Trip decline(@PathVariable String id, @Valid @RequestBody DriverRequest body) {
        return tripService.decline(id, body.driverId()).forDriver();
    }

    @ExceptionHandler(com.rideshare.trip.domain.OfferNotAvailableException.class)
    public ProblemDetail offerGone(com.rideshare.trip.domain.OfferNotAvailableException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
    }

    @PostMapping("/{id}/rating")
    public Trip rate(@PathVariable String id, @Valid @RequestBody RatingRequest body) {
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
