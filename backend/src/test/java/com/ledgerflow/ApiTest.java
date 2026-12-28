package com.ledgerflow;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.*;
import java.time.Instant;
import java.util.HexFormat;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.*;

class ApiTest extends Integration {
    @Value("${local.server.port}") int port;
    @Value("${ledger.operator-token}") String token;
    @Value("${ledger.webhook-secret}") String secret;
    HttpClient client = HttpClient.newHttpClient();

    HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/" + path))
                .header("Content-Type", "application/json");
    }

    HttpResponse<String> send(HttpRequest.Builder builder) throws Exception {
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    int hook(String body, long timestamp, String suffix) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(UTF_8), "HmacSHA256"));
        String signature = HexFormat.of().formatHex(mac.doFinal((timestamp + "." + body).getBytes(UTF_8)));
        return send(request("webhooks").header("X-Timestamp", Long.toString(timestamp))
                .header("X-Signature", signature).POST(HttpRequest.BodyPublishers.ofString(body + suffix))).statusCode();
    }

    @Test void exportAndReconcileRoundTrip() throws Exception {
        long a = wallet(), b = wallet();
        ledger.fund(key(), a, BigDecimal.TEN);
        String id = ledger.reserve(key(), a, b, BigDecimal.TEN);
        ledger.finish(id, com.ledgerflow.ledger.Ledger.Outcome.SETTLED);
        String date = db.queryForObject("SELECT DATE(posted_at) FROM journal WHERE operation_id=?",String.class,id);
        String auth = "Bearer " + token;
        var csv = send(request("reconciliation/export?day="+date).header("Authorization",auth));
        assertThat(csv.body()).contains(id+",10.00");
        var report = send(request("reconciliation?day="+date).header("Authorization",auth)
                .setHeader("Content-Type","text/csv").POST(HttpRequest.BodyPublishers.ofString(csv.body())));
        assertThat(report.statusCode()).isEqualTo(200);
        assertThat(report.body()).contains("\"issues\":[]");
        var reportId = db.queryForObject("SELECT id FROM settlement_reports ORDER BY created_at DESC LIMIT 1", String.class);
        assertThat(send(request("reconciliation/"+reportId).header("Authorization",auth)).body()).contains(reportId);
    }

    @Test void authenticationAndReplays() throws Exception {
        assertThat(send(request("overview")).statusCode()).isEqualTo(401);
        assertThat(send(request("overview").header("Authorization","Bearer "+token)).statusCode()).isEqualTo(200);
        long a = wallet(), b = wallet();
        ledger.fund(key(), a, BigDecimal.ONE);
        String id = ledger.reserve(key(), a, b, BigDecimal.ONE);
        String body = "{\"id\":\"" + id + "\",\"outcome\":\"SETTLED\"}";
        long now = Instant.now().getEpochSecond();
        assertThat(hook(body, now-360, "")).isEqualTo(401);
        assertThat(hook(body, now, " ")).isEqualTo(401);
        assertThat(available(b)).isZero();
        assertThat(hook(body, now, "")).isEqualTo(200);
        assertThat(hook(body, now, "")).isEqualTo(200);
        assertThat(hook(body.replace("SETTLED","FAILED"), now, "")).isEqualTo(409);
        assertThat(available(b)).isEqualByComparingTo("1");
        assertThat(db.queryForObject("SELECT COUNT(*) FROM outbox WHERE operation_id=?",Integer.class,id)).isEqualTo(2);
    }
}
