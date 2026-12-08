package com.rideshare.trip.auth;

import com.rideshare.common.security.JwtProperties;
import com.rideshare.trip.auth.sms.SmsProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * With SAFAR_ENV=production the service refuses to start on settings that are only safe for a demo:
 * login codes shown on screen, no SMS provider, a weak admin password, a known sign-in secret, or no
 * operator and grievance contact for the legal pages.
 */
@Component
public class ProductionGuard {

    private static final Logger log = LoggerFactory.getLogger(ProductionGuard.class);
    static final List<String> KNOWN_SECRETS = List.of("safar-local-only-jwt-secret-change-me-0123456789");
    static final List<String> WEAK_PASSWORDS = List.of("safar-admin", "admin", "password", "changeme", "change-me");

    public ProductionGuard(@Value("${safar.env:development}") String env, AuthProperties auth, SmsProperties sms,
                           JwtProperties jwt, com.rideshare.trip.privacy.LegalProperties legal) {
        List<String> problems = problems(env, auth, sms, jwt);
        if ("production".equalsIgnoreCase(env) && !legal.complete()) {
            problems = new ArrayList<>(problems);
            problems.add("set LEGAL_OPERATOR, LEGAL_ADDRESS and GRIEVANCE_EMAIL: the Terms, Privacy Policy and "
                    + "grievance contact must name who runs the service");
        }
        if (!problems.isEmpty()) {
            throw new IllegalStateException("Not safe to run in production:\n  - " + String.join("\n  - ", problems)
                    + "\nFix these in .env.production (see DEPLOY.md), or unset SAFAR_ENV for a local demo.");
        }
        if ("production".equalsIgnoreCase(env)) {
            log.info("Production mode: login codes are sent by {}", sms.provider());
        } else if (!sms.sends()) {
            log.warn("Demo mode: login codes are shown in the app (AUTH_DEV_OTP) because no SMS provider is set");
        }
    }

    static List<String> problems(String env, AuthProperties auth, SmsProperties sms, JwtProperties jwt) {
        List<String> out = new ArrayList<>();
        if (!"production".equalsIgnoreCase(env)) return out;
        if (auth.devOtp()) out.add("AUTH_DEV_OTP must be false (login codes would be shown to anyone)");
        if (!sms.sends()) out.add("set SMS_PROVIDER (msg91, fast2sms, twilio or webhook) so login codes reach phones");
        else if (sms.missing() != null) out.add("SMS_PROVIDER=" + sms.provider() + " needs " + sms.missing());
        String pw = auth.adminPassword();
        if (pw == null || pw.length() < 12 || WEAK_PASSWORDS.contains(pw.toLowerCase())) {
            out.add("ADMIN_PASSWORD must be at least 12 characters and not a default");
        }
        if (jwt.secret() == null || jwt.secret().length() < 32 || KNOWN_SECRETS.contains(jwt.secret())) {
            out.add("JWT_SECRET must be your own random value of 32+ characters");
        }
        return out;
    }
}
