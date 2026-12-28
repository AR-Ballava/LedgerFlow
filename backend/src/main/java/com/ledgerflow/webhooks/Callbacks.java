package com.ledgerflow.webhooks;

import com.ledgerflow.Problem;
import com.ledgerflow.ledger.Ledger;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.core.JacksonException;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.Instant;
import java.util.*;

@RestController
public class Callbacks {
    private final Ledger ledger;
    private final ObjectMapper mapper;
    private final SecretKeySpec key;

    public Callbacks(Ledger ledger, ObjectMapper mapper, @Value("${ledger.webhook-secret}") String secret) {
        this.ledger = ledger;
        this.mapper = mapper;
        this.key = new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
    }

    record Event(UUID id, Ledger.Outcome outcome) {}

    @PostMapping(value="/api/webhooks", consumes="application/json")
    void accept(@RequestHeader("X-Timestamp") String time, @RequestHeader("X-Signature") String signature,
                @RequestBody byte[] raw) throws GeneralSecurityException {
        long now = Instant.now().getEpochSecond();
        if (!time.matches("[0-9]{10}") || Math.abs(now - Long.parseLong(time)) > 300 ||
                !signature.matches("[a-fA-F0-9]{64}")) throw new Problem(401, "Invalid signature or time.");
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(key);
        mac.update((time + ".").getBytes(StandardCharsets.US_ASCII));
        if (!MessageDigest.isEqual(mac.doFinal(raw), HexFormat.of().parseHex(signature)))
            throw new Problem(401, "Invalid signature or time.");
        try {
            Event event = mapper.readValue(raw, Event.class);
            if (event == null || event.id == null || event.outcome == null)
                throw new Problem(400, "Missing payment ID or outcome.");
            ledger.finish(event.id.toString(), event.outcome);
        } catch (JacksonException ex) {
            throw new Problem(400, "Malformed webhook.");
        }
    }
}
