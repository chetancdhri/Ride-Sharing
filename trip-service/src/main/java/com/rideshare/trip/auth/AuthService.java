package com.rideshare.trip.auth;

import com.rideshare.common.security.Roles;
import com.rideshare.common.security.Tokens;
import com.rideshare.trip.auth.sms.SmsSender;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Mobile-number login with a one-time code (like Indian ride apps), and the admin password login.
 * Codes are kept hashed in Redis for 5 minutes with an attempt limit; sending is rate-limited per number.
 */
@Service
public class AuthService {

    public enum Kind { RIDER, DRIVER }

    public record CodeSent(int expiresInSeconds, String devOtp) {
    }

    public static class LoginFailed extends RuntimeException {
        public LoginFailed(String message) {
            super(message);
        }
    }

    public static class TooManyRequests extends RuntimeException {
        public TooManyRequests(String message) {
            super(message);
        }
    }

    private static final Pattern INDIAN_MOBILE = Pattern.compile("[6-9]\\d{9}");
    private final SecureRandom random = new SecureRandom();
    private final StringRedisTemplate redis;
    private final Tokens tokens;
    private final AuthProperties props;
    private final SmsSender sms;

    public AuthService(StringRedisTemplate redis, Tokens tokens, AuthProperties props, SmsSender sms) {
        this.redis = redis;
        this.tokens = tokens;
        this.props = props;
        this.sms = sms;
    }

    public CodeSent sendCode(String phone, Kind kind) {
        String p = normalise(phone);
        String sentKey = "auth:sent:" + p;
        Long sent = redis.opsForValue().increment(sentKey);
        if (sent != null && sent == 1) redis.expire(sentKey, Duration.ofHours(1));
        if (sent != null && sent > props.maxCodesPerHour()) {
            throw new TooManyRequests("Too many codes requested for this number. Try again in an hour.");
        }
        String code = String.format("%06d", random.nextInt(1_000_000));
        String key = codeKey(p, kind);
        redis.opsForHash().putAll(key, Map.of("hash", sha256(code), "attempts", "0"));
        redis.expire(key, props.otpTtl());
        if (sms != null && sms.sends()) {
            try {
                sms.sendCode(p, code, (int) Math.max(1, props.otpTtl().toMinutes()));
            } catch (SmsSender.SmsFailed e) {
                redis.delete(key);
                redis.opsForValue().decrement(sentKey); // a failed SMS doesn't use up the hourly allowance
                throw e;
            }
        }
        return new CodeSent((int) props.otpTtl().toSeconds(), props.devOtp() ? code : null);
    }

    public Tokens.Issued verify(String phone, Kind kind, String code, String name) {
        String p = normalise(phone);
        String key = codeKey(p, kind);
        Object hash = redis.opsForHash().get(key, "hash");
        if (hash == null) {
            throw new LoginFailed("The code has expired. Ask for a new one.");
        }
        Long attempts = redis.opsForHash().increment(key, "attempts", 1);
        if (attempts > props.maxAttempts()) {
            redis.delete(key);
            throw new LoginFailed("Too many wrong codes. Ask for a new one.");
        }
        if (code == null || !MessageDigest.isEqual(sha256(code.trim()).getBytes(StandardCharsets.UTF_8),
                hash.toString().getBytes(StandardCharsets.UTF_8))) {
            throw new LoginFailed("That code is not right. Check the SMS and try again.");
        }
        redis.delete(key);
        String subject = (kind == Kind.RIDER ? "rider-" : "partner-") + p;
        Map<String, Object> claims = new HashMap<>();
        claims.put("phone", p);
        if (name != null && !name.isBlank()) claims.put("name", name.trim().substring(0, Math.min(60, name.trim().length())));
        return tokens.issue(subject, List.of(kind == Kind.RIDER ? Roles.RIDER : Roles.DRIVER),
                tokens.properties().userTtl(), claims);
    }

    public Tokens.Issued admin(String password) {
        String expected = props.adminPassword();
        if (expected == null || expected.isBlank()) {
            throw new LoginFailed("Admin login is turned off. Set ADMIN_PASSWORD on trip-service to enable it.");
        }
        String failKey = "auth:admin-fails";
        String fails = redis.opsForValue().get(failKey);
        if (fails != null && Integer.parseInt(fails) >= 10) {
            throw new TooManyRequests("Too many wrong passwords. Try again in 15 minutes.");
        }
        if (password == null || !MessageDigest.isEqual(sha256(password).getBytes(StandardCharsets.UTF_8),
                sha256(expected).getBytes(StandardCharsets.UTF_8))) {
            Long n = redis.opsForValue().increment(failKey);
            if (n != null && n == 1) redis.expire(failKey, Duration.ofMinutes(15));
            throw new LoginFailed("Wrong admin password.");
        }
        return tokens.issue("admin", List.of(Roles.ADMIN), tokens.properties().adminTtl(), Map.of("name", "Admin"));
    }

    static String normalise(String phone) {
        String digits = phone == null ? "" : phone.replaceAll("\\D", "");
        if (digits.length() == 12 && digits.startsWith("91")) digits = digits.substring(2);
        if (!INDIAN_MOBILE.matcher(digits).matches()) {
            throw new IllegalArgumentException("Enter a valid 10-digit Indian mobile number.");
        }
        return digits;
    }

    private static String codeKey(String phone, Kind kind) {
        return "auth:otp:" + kind + ":" + phone;
    }

    private static String sha256(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(d);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
