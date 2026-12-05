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

    public AuthController(AuthService auth) {
        this.auth = auth;
    }

    public record CodeRequest(@NotBlank String phone, @NotNull AuthService.Kind role) {
    }

    public record VerifyRequest(@NotBlank String phone, @NotNull AuthService.Kind role, @NotBlank String otp,
                                @Size(max = 60) String name) {
    }

    public record AdminRequest(@NotBlank String password) {
    }

    @PostMapping("/otp")
    public AuthService.CodeSent sendCode(@Valid @RequestBody CodeRequest body) {
        return auth.sendCode(body.phone(), body.role());
    }

    @PostMapping("/verify")
    public Tokens.Issued verify(@Valid @RequestBody VerifyRequest body) {
        return auth.verify(body.phone(), body.role(), body.otp(), body.name());
    }

    @PostMapping("/admin")
    public Tokens.Issued admin(@Valid @RequestBody AdminRequest body) {
        return auth.admin(body.password());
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
