package com.rideshare.location.grpc;

import com.rideshare.location.config.LocationProperties;
import io.grpc.Server;
import io.grpc.netty.shaded.io.grpc.netty.NettyServerBuilder;
import io.grpc.protobuf.services.HealthStatusManager;
import io.grpc.protobuf.services.ProtoReflectionService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.concurrent.TimeUnit;

/** Runs the gRPC server alongside the servlet container and shuts it down gracefully. */
@Component
public class GrpcServerLifecycle implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(GrpcServerLifecycle.class);

    private final LocationGrpcService locationGrpcService;
    private final LocationProperties props;
    private final HealthStatusManager health = new HealthStatusManager();
    private volatile Server server;

    public GrpcServerLifecycle(LocationGrpcService locationGrpcService, LocationProperties props) {
        this.locationGrpcService = locationGrpcService;
        this.props = props;
    }

    @Override
    public void start() {
        try {
            server = NettyServerBuilder.forPort(props.grpcPort())
                    .addService(locationGrpcService)
                    .addService(health.getHealthService())         // grpc.health.v1 for k8s probes
                    .addService(ProtoReflectionService.newInstance()) // lets grpcurl discover the API
                    .keepAliveTime(30, TimeUnit.SECONDS)
                    .build()
                    .start();
            log.info("gRPC server listening on port {}", server.getPort());
        } catch (IOException e) {
            throw new UncheckedIOException("Could not start gRPC server", e);
        }
    }

    @Override
    public void stop() {
        if (server != null) {
            health.enterTerminalState();
            server.shutdown();
            try {
                if (!server.awaitTermination(10, TimeUnit.SECONDS)) {
                    server.shutdownNow();
                }
            } catch (InterruptedException e) {
                server.shutdownNow();
                Thread.currentThread().interrupt();
            }
        }
    }

    @Override
    public boolean isRunning() {
        return server != null && !server.isShutdown();
    }
}
