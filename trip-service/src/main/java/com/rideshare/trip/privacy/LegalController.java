package com.rideshare.trip.privacy;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/** Public: who runs the service and the grievance contact, filled into the /legal/ pages and the apps. */
@RestController
public class LegalController {

    private final LegalProperties legal;

    public LegalController(LegalProperties legal) {
        this.legal = legal;
    }

    @GetMapping("/api/v1/legal")
    public ResponseEntity<Map<String, Object>> legal() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("operator", legal.operator());
        m.put("address", legal.address());
        m.put("supportEmail", legal.supportEmail());
        m.put("grievanceName", legal.grievanceName());
        m.put("grievanceEmail", legal.grievanceEmail());
        m.put("grievancePhone", legal.grievancePhone());
        m.put("jurisdiction", legal.jurisdiction());
        m.put("retentionDays", legal.retentionDays());
        m.put("policyVersion", LegalProperties.POLICY_VERSION);
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofMinutes(10)).cachePublic()).body(m);
    }
}
