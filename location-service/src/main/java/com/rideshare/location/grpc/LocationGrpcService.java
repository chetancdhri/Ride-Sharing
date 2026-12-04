package com.rideshare.location.grpc;

import com.rideshare.location.domain.LocationService;
import com.rideshare.location.domain.NearbyDriver;
import com.rideshare.proto.location.LocationServiceGrpc;
import com.rideshare.proto.location.NearbyDriversRequest;
import com.rideshare.proto.location.NearbyDriversResponse;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
public class LocationGrpcService extends LocationServiceGrpc.LocationServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(LocationGrpcService.class);

    private final LocationService locationService;

    public LocationGrpcService(LocationService locationService) {
        this.locationService = locationService;
    }

    @Override
    public void findNearbyDrivers(NearbyDriversRequest request, StreamObserver<NearbyDriversResponse> response) {
        try {
            List<NearbyDriver> drivers = locationService.findNearby(request.getLatitude(), request.getLongitude(),
                    request.getRadiusKm(), request.getVehicleType(), request.getLimit());
            NearbyDriversResponse.Builder out = NearbyDriversResponse.newBuilder();
            for (NearbyDriver d : drivers) {
                out.addDrivers(com.rideshare.proto.location.NearbyDriver.newBuilder()
                        .setDriverId(d.driverId())
                        .setLatitude(d.latitude())
                        .setLongitude(d.longitude())
                        .setDistanceKm(d.distanceKm())
                        .setRating(d.rating())
                        .setVehicleType(d.vehicleType()));
            }
            response.onNext(out.build());
            response.onCompleted();
        } catch (IllegalArgumentException e) {
            // Client error: maps to INVALID_ARGUMENT so callers' circuit breakers can ignore it.
            response.onError(Status.INVALID_ARGUMENT.withDescription(e.getMessage()).asRuntimeException());
        } catch (Exception e) {
            log.error("FindNearbyDrivers failed", e);
            response.onError(Status.UNAVAILABLE.withDescription("geo index unavailable").withCause(e).asRuntimeException());
        }
    }
}
