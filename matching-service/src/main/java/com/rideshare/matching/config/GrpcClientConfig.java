package com.rideshare.matching.config;

import com.rideshare.proto.location.LocationServiceGrpc;
import io.grpc.ManagedChannel;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.concurrent.TimeUnit;

@Configuration
public class GrpcClientConfig {

    /**
     * One long-lived HTTP/2 channel, multiplexing all calls. "dns:///" plus round_robin spreads load
     * over every location-service pod behind a headless k8s Service, instead of pinning to one.
     */
    @Bean(destroyMethod = "shutdownNow")
    public ManagedChannel locationChannel(MatchingProperties props) {
        return NettyChannelBuilder.forTarget(props.locationTarget())
                .defaultLoadBalancingPolicy("round_robin")
                .keepAliveTime(30, TimeUnit.SECONDS)
                .usePlaintext() // in-cluster; use mTLS / a service mesh in production
                .build();
    }

    @Bean
    public LocationServiceGrpc.LocationServiceBlockingStub locationStub(ManagedChannel locationChannel) {
        return LocationServiceGrpc.newBlockingStub(locationChannel);
    }
}
