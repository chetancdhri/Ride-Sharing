package com.rideshare.common.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Who did what, for accountability: admin sign-ins (and failed attempts), support actions on rides and partners,
 * data downloads and account deletions. Kept in Redis (newest first, the last {@value #MAX} entries) and shown
 * in the admin console. Entries never hold a person's mobile number: deleted accounts are recorded by pseudonym.
 */
public class AuditLog {

    public record Entry(Instant at, String actor, String action, String target, String detail, String ip) {
    }

    static final String KEY = "audit:log";
    static final int MAX = 10_000;
    private static final Logger log = LoggerFactory.getLogger("audit");
    private static final ObjectMapper JSON = new ObjectMapper().registerModule(new JavaTimeModule())
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);

    private final StringRedisTemplate redis;
    private final Clock clock;

    public AuditLog(StringRedisTemplate redis, Clock clock) {
        this.redis = redis;
        this.clock = clock;
    }

    public void record(String actor, String action, String target, String detail) {
        Entry e = new Entry(clock.instant(), actor, action, target, detail, clientIp());
        log.info("{} {} {} {}", e.actor(), e.action(), e.target() == null ? "-" : e.target(), e.detail() == null ? "" : e.detail());
        try {
            redis.opsForList().leftPush(KEY, JSON.writeValueAsString(e));
            redis.opsForList().trim(KEY, 0, MAX - 1);
        } catch (Exception ex) {
            log.warn("Could not store audit entry: {}", ex.toString());
        }
    }

    public List<Entry> recent(int limit) {
        List<String> raw = redis.opsForList().range(KEY, 0, Math.max(1, Math.min(limit, 1000)) - 1);
        List<Entry> out = new ArrayList<>();
        if (raw == null) return out;
        for (String r : raw) {
            try {
                out.add(JSON.readValue(r, Entry.class));
            } catch (Exception ignored) {
                // skip a corrupt entry
            }
        }
        return out;
    }

    /** The visitor's address as nginx saw it (it appends it to X-Forwarded-For), or the direct peer. */
    static String clientIp() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes a)) return null;
        HttpServletRequest req = a.getRequest();
        String xff = req.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            String[] parts = xff.split(",");
            return parts[parts.length - 1].trim();
        }
        return req.getRemoteAddr();
    }
}
