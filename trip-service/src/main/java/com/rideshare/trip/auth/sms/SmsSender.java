package com.rideshare.trip.auth.sms;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;

/** Sends the one-time login code by SMS through the configured provider (see {@link SmsProperties}). */
@Component
public class SmsSender {

    /** The SMS could not be sent; the user is asked to try again. */
    public static class SmsFailed extends RuntimeException {
        public SmsFailed(String message, Throwable cause) {
            super(message, cause);
        }
    }

    private static final Logger log = LoggerFactory.getLogger(SmsSender.class);
    private final SmsProperties props;
    private final RestClient http;

    public SmsSender(SmsProperties props, RestClient.Builder builder) {
        this.props = props;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(3_000);
        factory.setReadTimeout(8_000);
        this.http = builder.clone().requestFactory(factory).build();
    }

    public boolean sends() {
        return props.sends();
    }

    public String provider() {
        return props.provider();
    }

    /** @param phone a 10-digit Indian mobile number */
    public void sendCode(String phone, String code, int minutesValid) {
        if (!props.sends()) return;
        String message = code + " is your " + props.appName() + " login code. It is valid for " + minutesValid
                + " minutes. Do not share it with anyone.";
        try {
            switch (props.provider()) {
                case "msg91" -> http.post().uri(props.msg91Url() + "/api/v5/flow")
                        .header("authkey", props.msg91AuthKey())
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(Map.of("template_id", props.msg91TemplateId(), "short_url", "0",
                                "recipients", List.of(Map.of("mobiles", "91" + phone, "otp", code))))
                        .retrieve().toBodilessEntity();
                case "fast2sms" -> http.post().uri(props.fast2smsUrl() + "/dev/bulkV2")
                        .header("authorization", props.fast2smsApiKey())
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(Map.of("route", "otp", "variables_values", code, "numbers", phone))
                        .retrieve().toBodilessEntity();
                case "twilio" -> {
                    var form = new LinkedMultiValueMap<String, String>();
                    form.add("To", "+91" + phone);
                    form.add(props.twilioFrom().startsWith("MG") ? "MessagingServiceSid" : "From", props.twilioFrom());
                    form.add("Body", message);
                    String basic = Base64.getEncoder().encodeToString(
                            (props.twilioAccountSid() + ":" + props.twilioAuthToken()).getBytes(StandardCharsets.UTF_8));
                    http.post().uri(props.twilioUrl() + "/2010-04-01/Accounts/{sid}/Messages.json", props.twilioAccountSid())
                            .header("Authorization", "Basic " + basic)
                            .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                            .body(form).retrieve().toBodilessEntity();
                }
                case "webhook" -> {
                    var req = http.post().uri(props.webhookUrl()).contentType(MediaType.APPLICATION_JSON);
                    if (props.webhookToken() != null && !props.webhookToken().isBlank()) {
                        req = req.header("Authorization", "Bearer " + props.webhookToken());
                    }
                    req.body(Map.of("phone", "+91" + phone, "code", code, "message", message)).retrieve().toBodilessEntity();
                }
                default -> throw new IllegalStateException("Unknown SMS provider " + props.provider());
            }
            log.info("Login code sent by {} to +91 ******{}", props.provider(), phone.substring(phone.length() - 4));
        } catch (RestClientException | IllegalStateException e) {
            log.warn("Could not send the login code by {}: {}", props.provider(), e.getMessage());
            throw new SmsFailed("We couldn't send the SMS right now. Please try again in a minute.", e);
        }
    }
}
