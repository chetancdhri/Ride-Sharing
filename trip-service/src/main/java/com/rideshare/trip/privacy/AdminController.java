package com.rideshare.trip.privacy;

import com.rideshare.common.security.AuditLog;
import com.rideshare.common.security.Caller;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** Admin: the audit log (sign-ins, support actions, account deletions), newest first. */
@RestController
@RequestMapping("/api/v1/admin")
public class AdminController {

    private final ObjectProvider<AuditLog> audit;

    public AdminController(ObjectProvider<AuditLog> audit) {
        this.audit = audit;
    }

    @GetMapping("/audit")
    public List<AuditLog.Entry> audit(@RequestParam(defaultValue = "200") int limit) {
        Caller c = Caller.current();
        c.require(c.isAdmin());
        AuditLog a = audit.getIfAvailable();
        return a == null ? List.of() : a.recent(limit);
    }
}
