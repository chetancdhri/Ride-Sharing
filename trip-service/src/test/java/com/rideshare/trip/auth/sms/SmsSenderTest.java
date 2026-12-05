package com.rideshare.trip.auth.sms;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Each SMS provider against a local stand-in for its API. */
class SmsSenderTest {

    private HttpServer server;
    private final Map<String, String> seen = new ConcurrentHashMap<>();
    private int status = 200;

    @AfterEach
    void stop() {
        if (server != null) server.stop(0);
    }

    private String start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            seen.put(ex.getRequestURI().getPath(), "auth=" + ex.getRequestHeaders().getFirst("Authorization")
                    + " authkey=" + ex.getRequestHeaders().getFirst("authkey")
                    + " lower=" + ex.getRequestHeaders().getFirst("authorization") + " body=" + body);
            byte[] b = "{}".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(status, b.length);
            ex.getResponseBody().write(b);
            ex.close();
        });
        server.start();
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private SmsSender sender(String provider, String url) {
        return new SmsSender(new SmsProperties(provider, "Safar", "mkey", "tmpl-1", url, "fkey", url,
                "AC123", "ttoken", "+15005550006", url, url + "/hook", "hooktoken"), RestClient.builder());
    }

    @Test
    void msg91SendsTheCodeToTheDltTemplate() throws Exception {
        sender("msg91", start()).sendCode("9876543210", "123456", 5);
        assertThat(seen.get("/api/v5/flow")).contains("authkey=mkey").contains("\"template_id\":\"tmpl-1\"")
                .contains("\"mobiles\":\"919876543210\"").contains("\"otp\":\"123456\"");
    }

    @Test
    void fast2smsUsesTheOtpRoute() throws Exception {
        sender("fast2sms", start()).sendCode("9876543210", "123456", 5);
        assertThat(seen.get("/dev/bulkV2")).contains("\"route\":\"otp\"").contains("\"numbers\":\"9876543210\"")
                .contains("\"variables_values\":\"123456\"");
    }

    @Test
    void twilioSendsAMessageWithBasicAuth() throws Exception {
        sender("twilio", start()).sendCode("9876543210", "123456", 5);
        assertThat(seen.get("/2010-04-01/Accounts/AC123/Messages.json")).contains("auth=Basic ")
                .contains("To=%2B919876543210").contains("123456+is+your+Safar+login+code");
    }

    @Test
    void webhookPostsJsonWithBearerToken() throws Exception {
        sender("webhook", start()).sendCode("9876543210", "123456", 5);
        assertThat(seen.get("/hook")).contains("auth=Bearer hooktoken").contains("\"phone\":\"+919876543210\"")
                .contains("\"code\":\"123456\"");
    }

    @Test
    void aRefusedSmsIsReportedAndNoneSendsNothing() throws Exception {
        String url = start();
        status = 401;
        assertThatThrownBy(() -> sender("msg91", url).sendCode("9876543210", "123456", 5))
                .isInstanceOf(SmsSender.SmsFailed.class);
        seen.clear();
        sender("none", url).sendCode("9876543210", "123456", 5);
        assertThat(seen).isEmpty();
    }

    @Test
    void reportsWhatAProviderStillNeeds() {
        assertThat(new SmsProperties("msg91", null, "k", "", null, null, null, null, null, null, null, null, null).missing())
                .isEqualTo("MSG91_TEMPLATE_ID");
        assertThat(new SmsProperties("carrier-pigeon", null, null, null, null, null, null, null, null, null, null, null, null)
                .missing()).contains("known SMS_PROVIDER");
        assertThat(new SmsProperties(null, null, null, null, null, null, null, null, null, null, null, null, null).sends()).isFalse();
    }
}
