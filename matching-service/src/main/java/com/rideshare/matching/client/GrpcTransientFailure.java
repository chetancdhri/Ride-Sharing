package com.rideshare.matching.client;

import io.grpc.Status;
import io.grpc.StatusRuntimeException;

import java.util.EnumSet;
import java.util.Set;
import java.util.function.Predicate;

/**
 * Decides which gRPC failures count against the circuit breaker and are worth retrying.
 * INVALID_ARGUMENT, NOT_FOUND etc. are caller bugs: retrying cannot help, and they say nothing
 * about the health of location-service, so they must not trip the breaker.
 */
public class GrpcTransientFailure implements Predicate<Throwable> {

    private static final Set<Status.Code> TRANSIENT = EnumSet.of(
            Status.Code.UNAVAILABLE, Status.Code.DEADLINE_EXCEEDED, Status.Code.RESOURCE_EXHAUSTED,
            Status.Code.INTERNAL, Status.Code.UNKNOWN, Status.Code.ABORTED);

    @Override
    public boolean test(Throwable t) {
        return t instanceof StatusRuntimeException e && TRANSIENT.contains(e.getStatus().getCode());
    }
}
