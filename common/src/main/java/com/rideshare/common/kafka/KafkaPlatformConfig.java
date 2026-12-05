package com.rideshare.common.kafka;

import com.rideshare.common.events.Topics;
import org.apache.kafka.clients.admin.NewTopic;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.KafkaAdmin;
import org.springframework.kafka.core.KafkaOperations;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.util.backoff.ExponentialBackOff;

import java.util.ArrayList;
import java.util.List;

/**
 * Shared Kafka conventions, imported by every service:
 * <ul>
 *   <li>Topics (and their dead-letter topics) are declared once, with the same partition count,
 *       so the DLT recoverer can always publish to the same partition number.</li>
 *   <li>Listener failures are retried with exponential back-off, then parked on {@code <topic>.DLT}.
 *       Malformed payloads skip retries entirely.</li>
 * </ul>
 */
@Configuration
public class KafkaPlatformConfig {

    private static final Logger log = LoggerFactory.getLogger(KafkaPlatformConfig.class);

    @Bean
    public KafkaAdmin.NewTopics platformTopics(
            @Value("${rideshare.kafka.partitions:6}") int partitions,
            @Value("${rideshare.kafka.replicas:1}") int replicas) {
        List<NewTopic> topics = new ArrayList<>();
        for (String name : List.of(Topics.RIDE_REQUESTED, Topics.RIDE_MATCHED, Topics.RIDE_MATCH_FAILED,
                Topics.TRIP_ENDED, Topics.DRIVER_LOCATION, Topics.TRIP_RATED,
                Topics.RIDE_OFFERED, Topics.OFFER_DECLINED)) {
            topics.add(TopicBuilder.name(name).partitions(partitions).replicas(replicas).build());
            topics.add(TopicBuilder.name(name + ".DLT").partitions(partitions).replicas(replicas).build());
        }
        return new KafkaAdmin.NewTopics(topics.toArray(NewTopic[]::new));
    }

    @Bean
    public CommonErrorHandler kafkaErrorHandler(KafkaOperations<Object, Object> template) {
        DeadLetterPublishingRecoverer recoverer = new DeadLetterPublishingRecoverer(template);
        ExponentialBackOff backOff = new ExponentialBackOff(200, 2.0);
        backOff.setMaxElapsedTime(5_000);
        DefaultErrorHandler handler = new DefaultErrorHandler((record, ex) -> {
            log.error("Sending record to DLT topic={} key={} cause={}", record.topic(), record.key(), ex.getMessage());
            recoverer.accept(record, ex);
        }, backOff);
        handler.addNotRetryableExceptions(EventJson.MalformedEventException.class, IllegalArgumentException.class);
        return handler;
    }
}
