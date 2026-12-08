package com.rideshare.trip.domain;

import com.rideshare.proto.location.VehicleType;

import java.time.Instant;

/**
 * Immutable snapshot; every state change produces a new instance with a bumped version.
 *
 * @param otp           4-digit ride PIN shown only to the rider. The driver must enter it to start the trip,
 *                      which proves the right rider got into the right vehicle.
 * @param failureReason why the trip did not happen: a matching failure, or who cancelled (RIDER_CANCELLED,
 *                      RIDER_NO_SHOW)
 * @param rating        stars (1-5) the rider gave the driver after a completed trip
 * @param offer         while REQUESTED: the driver the trip is currently offered to
 */
public record Trip(
        String id,
        String riderId,
        VehicleType vehicleType,
        GeoPoint pickup,
        GeoPoint dropoff,
        TripStatus status,
        FareQuote fare,
        PaymentMethod paymentMethod,
        String otp,
        String driverId,
        Integer pickupEtaMinutes,
        String failureReason,
        Integer rating,
        Offer offer,
        Instant createdAt,
        Instant updatedAt,
        long version) {

    public Trip transition(TripStatus target, Instant at) {
        if (!status.canTransitionTo(target)) {
            throw new IllegalTransitionException(id, status, target);
        }
        return copy(target, otp, driverId, pickupEtaMinutes, failureReason, rating, at, version + 1);
    }

    public Trip assign(String driver, int etaMinutes, Instant at) {
        Trip t = transition(TripStatus.DRIVER_ASSIGNED, at);
        return t.copy(t.status, otp, driver, etaMinutes, null, rating, at, t.version).withOffer(null);
    }

    /** Matching offered the trip to a driver; the trip stays REQUESTED until they accept. */
    public Trip offerTo(Offer newOffer, Instant at) {
        if (status != TripStatus.REQUESTED) {
            throw new IllegalTransitionException("Trip " + id + " is " + status + ", it cannot be offered");
        }
        return copy(status, otp, driverId, pickupEtaMinutes, failureReason, rating, at, version + 1).withOffer(newOffer);
    }

    /** The offered driver accepts in time: they are assigned. */
    public Trip acceptOffer(String driver, Instant at) {
        if (status != TripStatus.REQUESTED || offer == null || !offer.driverId().equals(driver)) {
            throw new OfferNotAvailableException("This ride is no longer available");
        }
        if (offer.expired(at)) {
            throw new OfferNotAvailableException("This ride request has expired");
        }
        return assign(driver, offer.etaMinutes(), at);
    }

    /** The offered driver declines, or the offer ran out. */
    public Trip withdrawOffer(String driver, Instant at) {
        if (status != TripStatus.REQUESTED || offer == null || !offer.driverId().equals(driver)) {
            throw new OfferNotAvailableException("This ride is no longer offered to you");
        }
        return copy(status, otp, driverId, pickupEtaMinutes, failureReason, rating, at, version + 1).withOffer(null);
    }

    public Trip start(String enteredOtp, Instant at) {
        if (status == TripStatus.DRIVER_ASSIGNED && (enteredOtp == null || !otp.equals(enteredOtp.trim()))) {
            throw new IncorrectOtpException();
        }
        return transition(TripStatus.IN_PROGRESS, at);
    }

    /** The offer (if any) is kept, so the service can release the driver it was offered to. */
    public Trip cancel(String reason, Instant at) {
        Trip t = transition(TripStatus.CANCELLED, at);
        return t.copy(t.status, otp, driverId, pickupEtaMinutes, reason, rating, at, t.version);
    }

    public Trip fail(String reason, Instant at) {
        Trip t = transition(TripStatus.NO_DRIVER_FOUND, at);
        return t.copy(t.status, otp, null, null, reason, rating, at, t.version).withOffer(null);
    }

    /** The rider rates the driver once, after a completed trip. */
    public Trip rate(int stars, Instant at) {
        if (stars < 1 || stars > 5) {
            throw new IllegalArgumentException("Rating must be 1 to 5 stars");
        }
        if (status != TripStatus.COMPLETED || driverId == null) {
            throw new IllegalTransitionException("Only a completed trip can be rated (trip " + id + " is " + status + ")");
        }
        if (rating != null) {
            throw new IllegalTransitionException("Trip " + id + " is already rated");
        }
        return copy(status, otp, driverId, pickupEtaMinutes, failureReason, stars, at, version + 1);
    }

    /** Same trip with a different driver id, used to release a driver matched after cancellation. */
    public Trip withDriver(String driver) {
        return copy(status, otp, driver, pickupEtaMinutes, failureReason, rating, updatedAt, version);
    }

    /** The driver-facing view: everything except the OTP, which the rider tells the driver in person. */
    public Trip forDriver() {
        return copy(status, null, driverId, pickupEtaMinutes, failureReason, rating, updatedAt, version);
    }

    /**
     * The same trip shown with other ids for the people in it (pseudonyms instead of ids that contain a mobile
     * number). Only for answers sent to someone; never stored.
     */
    public Trip withIds(java.util.function.UnaryOperator<String> rider, java.util.function.UnaryOperator<String> driver) {
        Offer o = offer == null ? null
                : new Offer(driver.apply(offer.driverId()), offer.distanceKm(), offer.etaMinutes(), offer.expiresAt(), offer.attempt());
        return new Trip(id, rider.apply(riderId), vehicleType, pickup, dropoff, status, fare, paymentMethod, otp,
                driverId == null ? null : driver.apply(driverId), pickupEtaMinutes, failureReason, rating, o, createdAt,
                updatedAt, version);
    }

    /**
     * After the rider deleted their account: the ride is kept for the partner's earnings and the accounts, but no
     * longer points to the rider, and pickup and drop are reduced to the area (about 1 km), without addresses.
     */
    public Trip forgetRider(String anonymousId, Instant at) {
        return new Trip(id, anonymousId, vehicleType, coarse(pickup), coarse(dropoff), status, fare, paymentMethod, null,
                driverId, pickupEtaMinutes, failureReason, rating, null, createdAt, at, version + 1);
    }

    /** After the partner deleted their account: the rider keeps the ride in their history, without the partner's id. */
    public Trip forgetDriver(String anonymousId, Instant at) {
        return new Trip(id, riderId, vehicleType, pickup, dropoff, status, fare, paymentMethod, otp, anonymousId,
                pickupEtaMinutes, failureReason, rating, null, createdAt, at, version + 1);
    }

    private static GeoPoint coarse(GeoPoint p) {
        if (p == null) return null;
        return new GeoPoint(Math.round(p.lat() * 100) / 100.0, Math.round(p.lon() * 100) / 100.0, null, null, p.city());
    }

    private Trip copy(TripStatus newStatus, String newOtp, String newDriver, Integer eta, String reason,
                      Integer newRating, Instant at, long newVersion) {
        return new Trip(id, riderId, vehicleType, pickup, dropoff, newStatus, fare, paymentMethod, newOtp, newDriver,
                eta, reason, newRating, offer, createdAt, at, newVersion);
    }

    private Trip withOffer(Offer newOffer) {
        return new Trip(id, riderId, vehicleType, pickup, dropoff, status, fare, paymentMethod, otp, driverId,
                pickupEtaMinutes, failureReason, rating, newOffer, createdAt, updatedAt, version);
    }
}
