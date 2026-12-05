package com.rideshare.trip.auth.sms;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Where login codes are sent (SMS_PROVIDER):
 * <ul>
 *   <li>{@code none}: nothing is sent. Only for trying it out with AUTH_DEV_OTP=true (the code shows in the app).</li>
 *   <li>{@code msg91}: MSG91 Flow API (India, DLT-registered template with an {@code ##otp##} variable).</li>
 *   <li>{@code fast2sms}: Fast2SMS OTP route (India).</li>
 *   <li>{@code twilio}: Twilio Programmable Messaging.</li>
 *   <li>{@code webhook}: POST {"phone","code","message"} as JSON to your own URL, for any other gateway.</li>
 * </ul>
 * The *Url settings exist for tests; leave them empty.
 */
@ConfigurationProperties(prefix = "auth.sms")
public record SmsProperties(String provider, String appName,
                            String msg91AuthKey, String msg91TemplateId, String msg91Url,
                            String fast2smsApiKey, String fast2smsUrl,
                            String twilioAccountSid, String twilioAuthToken, String twilioFrom, String twilioUrl,
                            String webhookUrl, String webhookToken) {

    public SmsProperties {
        provider = provider == null || provider.isBlank() ? "none" : provider.trim().toLowerCase();
        if (appName == null || appName.isBlank()) appName = "Safar";
        if (msg91Url == null || msg91Url.isBlank()) msg91Url = "https://control.msg91.com";
        if (fast2smsUrl == null || fast2smsUrl.isBlank()) fast2smsUrl = "https://www.fast2sms.com";
        if (twilioUrl == null || twilioUrl.isBlank()) twilioUrl = "https://api.twilio.com";
    }

    /** True if codes actually leave the server. */
    public boolean sends() {
        return !"none".equals(provider);
    }

    /** What is missing for the chosen provider, or null if it is fully set up. */
    public String missing() {
        return switch (provider) {
            case "none" -> null;
            case "msg91" -> blank(msg91AuthKey) ? "MSG91_AUTH_KEY" : blank(msg91TemplateId) ? "MSG91_TEMPLATE_ID" : null;
            case "fast2sms" -> blank(fast2smsApiKey) ? "FAST2SMS_API_KEY" : null;
            case "twilio" -> blank(twilioAccountSid) ? "TWILIO_ACCOUNT_SID" : blank(twilioAuthToken) ? "TWILIO_AUTH_TOKEN"
                    : blank(twilioFrom) ? "TWILIO_FROM" : null;
            case "webhook" -> blank(webhookUrl) ? "SMS_WEBHOOK_URL" : null;
            default -> "a known SMS_PROVIDER (none, msg91, fast2sms, twilio or webhook), not '" + provider + "'";
        };
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    @Override
    public String toString() { // never log credentials
        return "SmsProperties[provider=" + provider + "]";
    }
}
