package com.rideshare.trip.privacy;

import com.rideshare.common.security.AuditLog;
import com.rideshare.common.security.Caller;
import com.rideshare.common.security.Pseudonyms;
import com.rideshare.common.security.Roles;
import com.rideshare.common.security.TokenRevocation;
import com.rideshare.trip.domain.IllegalTransitionException;
import com.rideshare.trip.domain.Trip;
import com.rideshare.trip.domain.TripService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The signed-in person's rights over their own data (DPDP Act 2023): see and download everything Safar holds about
 * them, and delete their account. Travellers and partners only; admin and service logins have no personal account.
 */
@RestController
@RequestMapping("/api/v1/me")
public class AccountController {

    private final TripService trips;
    private final ConsentStore consent;
    private final Pseudonyms pseudonyms;
    private final ObjectProvider<TokenRevocation> revocation;
    private final ObjectProvider<AuditLog> audit;
    private final LegalProperties legal;

    public AccountController(TripService trips, ConsentStore consent, Pseudonyms pseudonyms,
                             ObjectProvider<TokenRevocation> revocation, ObjectProvider<AuditLog> audit,
                             LegalProperties legal) {
        this.trips = trips;
        this.consent = consent;
        this.pseudonyms = pseudonyms;
        this.revocation = revocation;
        this.audit = audit;
        this.legal = legal;
    }

    /** Everything held about the caller, as a JSON download. */
    @GetMapping("/data")
    public ResponseEntity<Map<String, Object>> export() {
        Caller c = person();
        boolean rider = c.has(Roles.RIDER);
        Map<String, Object> claims = claims();
        Map<String, Object> account = new LinkedHashMap<>();
        account.put("id", c.subject());
        account.put("type", rider ? "Traveller" : "Partner");
        account.put("mobile", claims.get("phone"));
        account.put("name", claims.get("name"));
        // The other person in each ride appears by pseudonym, as in the apps.
        List<Trip> rides = rider
                ? trips.search(c.subject(), null, null, 200).stream().map(t -> t.withIds(r -> r, pseudonyms::of)).toList()
                : trips.search(null, c.subject(), null, 200).stream()
                        .map(t -> t.forDriver().withIds(pseudonyms::of, d -> d)).toList();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("service", "Safar");
        out.put("operator", legal.operator());
        out.put("exportedAt", Instant.now().toString());
        out.put("account", account);
        out.put("consent", consent.get(c.subject()));
        out.put("rides", rides);
        out.put("notes", List.of(
                "Rides are kept for " + legal.retentionDays() + " days after they end, then deleted.",
                rider ? "Saved places are stored only in your browser, not on Safar's servers."
                        : "Your live location, vehicle and rating are held by the partner service and are "
                        + "included in the partner app's download.",
                "Other people in your rides are shown by a pseudonym, not by their mobile number."));
        audit("data.export", c);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"safar-my-data.json\"")
                .body(out);
    }

    /**
     * Deletes the account: rides are anonymised (kept without the person, for the other party and the accounts),
     * consent records removed and every login of this account signed out. Partners first delete their partner
     * profile (DELETE /api/v1/drivers/{id}); the apps do both.
     */
    @DeleteMapping
    public ResponseEntity<Void> delete() {
        Caller c = person();
        int rides = c.has(Roles.RIDER) ? trips.forgetRider(c.subject()) : trips.forgetDriver(c.subject());
        consent.forget(c.subject());
        TokenRevocation r = revocation.getIfAvailable();
        if (r != null) r.revokeAll(c.subject());
        AuditLog a = audit.getIfAvailable();
        if (a != null) a.record(pseudonyms.of(c.subject()), "account.delete", null,
                rides + (rides == 1 ? " ride" : " rides") + " anonymised");
        return ResponseEntity.noContent().build();
    }

    private void audit(String action, Caller c) {
        AuditLog a = audit.getIfAvailable();
        if (a != null) a.record(pseudonyms.of(c.subject()), action, null, null);
    }

    private static Caller person() {
        Caller c = Caller.current();
        c.require(c.has(Roles.RIDER) || c.has(Roles.DRIVER));
        return c;
    }

    private static Map<String, Object> claims() {
        return SecurityContextHolder.getContext().getAuthentication() instanceof JwtAuthenticationToken j
                ? j.getToken().getClaims() : Map.of();
    }

    @ExceptionHandler(IllegalTransitionException.class)
    public ProblemDetail busy(IllegalTransitionException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
    }
}
