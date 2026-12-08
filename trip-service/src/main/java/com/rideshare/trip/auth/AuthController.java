package com.rideshare.trip.auth;

import com.rideshare.common.security.Tokens;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.*;

/** Sign-in for travellers and drivers (mobile number + one-time code) and for the admin console. */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService auth;
    private final com.rideshare.trip.privacy.ConsentStore consent;
    private final org.springframework.beans.factory.ObjectProvider<com.rideshare.common.security.TokenRevocation> revocation;
    private final org.springframework.beans.factory.ObjectProvider<com.rideshare.common.security.AuditLog> audit;

    public AuthController(AuthService auth, com.rideshare.trip.privacy.ConsentStore consent,
                          org.springframework.beans.factory.ObjectProvider<com.rideshare.common.security.TokenRevocation> revocation,
                          org.springframework.beans.factory.ObjectProvider<com.rideshare.common.security.AuditLog> audit) {
        this.auth = auth;
        this.consent = consent;
        this.revocation = revocation;
        this.audit = audit;
    }

    public record CodeRequest(@NotBlank String phone, @NotNull AuthService.Kind role) {
    }

    /** acceptTerms: the person ticked "I agree to the Terms of Service and Privacy Policy" (required). */
    public record VerifyRequest(@NotBlank String phone, @NotNull AuthService.Kind role, @NotBlank String otp,
                                @Size(max = 60) String name, Boolean acceptTerms) {
    }

    public record AdminRequest(@NotBlank String password) {
    }

    @PostMapping("/otp")
    public AuthService.CodeSent sendCode(@Valid @RequestBody CodeRequest body) {
        return auth.sendCode(body.phone(), body.role());
    }

    @PostMapping("/verify")
    public Tokens.Issued verify(@Valid @RequestBody VerifyRequest body) {
        if (!Boolean.TRUE.equals(body.acceptTerms())) {
            throw new IllegalArgumentException("Please accept the Terms of Service and Privacy Policy to continue.");
        }
        Tokens.Issued issued = auth.verify(body.phone(), body.role(), body.otp(), body.name());
        consent.record(issued.subject());
        return issued;
    }

    @PostMapping("/admin")
    public Tokens.Issued admin(@Valid @RequestBody AdminRequest body) {
        var log = audit.getIfAvailable();
        try {
            Tokens.Issued issued = auth.admin(body.password());
            if (log != null) log.record("admin", "admin.login", null, null);
            return issued;
        } catch (AuthService.LoginFailed | AuthService.TooManyRequests e) {
            if (log != null) log.record("unknown", "admin.login-failed", null, e.getMessage());
            throw e;
        }
    }

    /** Signs out this login token everywhere (it stops working on every service at once). */
    @PostMapping("/logout")
    public org.springframework.http.ResponseEntity<Void> logout() {
        var a = org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        var r = revocation.getIfAvailable();
        if (a instanceof org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken j && r != null) {
            r.revoke(j.getToken().getId(), j.getToken().getExpiresAt());
        }
        return org.springframework.http.ResponseEntity.noContent().build();
    }

    @ExceptionHandler(AuthService.LoginFailed.class)
    public ProblemDetail failed(AuthService.LoginFailed e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, e.getMessage());
    }

    @ExceptionHandler(com.rideshare.trip.auth.sms.SmsSender.SmsFailed.class)
    public ProblemDetail smsFailed(com.rideshare.trip.auth.sms.SmsSender.SmsFailed e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.SERVICE_UNAVAILABLE, e.getMessage());
    }

    @ExceptionHandler(AuthService.TooManyRequests.class)
    public ProblemDetail tooMany(AuthService.TooManyRequests e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.TOO_MANY_REQUESTS, e.getMessage());
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ProblemDetail bad(IllegalArgumentException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
    }
}
