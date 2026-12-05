package com.rideshare.trip.web;

import com.rideshare.common.events.TripType;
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
     * @param type        RIDE (passenger) or DELIVERY (food order; pickup = restaurant, dropoff = customer)
     * @param vehicleType optional; defaults to CAR for rides and BIKE for deliveries
     */
    public record TripRequest(@NotBlank String riderId, @NotNull TripType type, VehicleType vehicleType,
                              @NotNull @Valid GeoPoint pickup, @NotNull @Valid GeoPoint dropoff) {
    }

    /** 202: the trip is accepted; matching happens asynchronously, poll GET (or push via websocket). */
    @PostMapping
    public ResponseEntity<Trip> request(@Valid @RequestBody TripRequest body) {
        Trip trip = tripService.request(body.riderId(), body.type(), body.vehicleType(), body.pickup(), body.dropoff());
        return ResponseEntity.accepted().location(URI.create("/api/v1/trips/" + trip.id())).body(trip);
    }

    @GetMapping
    public java.util.List<Trip> search(@RequestParam(required = false) String riderId,
                                       @RequestParam(required = false) String driverId,
                                       @RequestParam(required = false) Boolean active,
                                       @RequestParam(defaultValue = "50") int limit) {
        return tripService.search(riderId, driverId, active, limit);
    }

    @GetMapping("/{id}")
    public Trip get(@PathVariable String id) {
        return tripService.get(id);
    }

    @PostMapping("/{id}/start")
    public Trip start(@PathVariable String id) {
        return tripService.start(id);
    }

    @PostMapping("/{id}/complete")
    public Trip complete(@PathVariable String id) {
        return tripService.complete(id);
    }

    @PostMapping("/{id}/cancel")
    public Trip cancel(@PathVariable String id) {
        return tripService.cancel(id);
    }

    @ExceptionHandler(NoSuchElementException.class)
    public ProblemDetail notFound(NoSuchElementException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, e.getMessage());
    }

    @ExceptionHandler(IllegalTransitionException.class)
    public ProblemDetail conflict(IllegalTransitionException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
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
