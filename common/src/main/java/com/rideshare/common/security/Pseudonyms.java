package com.rideshare.common.security;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.HexFormat;

/**
 * Account ids contain the person's mobile number (rider-98xxxxxxxx, partner-98xxxxxxxx). Whenever one person's id
 * would be shown to someone else (a rider seeing their partner, partners on the map, a partner seeing their
 * rider), it is replaced by a pseudonym: a keyed hash that is stable (the same person always gets the same one,
 * on every service) but cannot be turned back into the number without the server's secret.
 */
public class Pseudonyms {

    public static final String PREFIX = "p-";
    private final SecretKeySpec key;

    public Pseudonyms(JwtProperties props) {
        this.key = new SecretKeySpec(props.key(), "HmacSHA256");
    }

    public String of(String id) {
        if (id == null) return null;
        if (id.startsWith(PREFIX)) return id;
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            byte[] h = mac.doFinal(("pseudonym:" + id).getBytes(StandardCharsets.UTF_8));
            return PREFIX + HexFormat.of().formatHex(h, 0, 8);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
