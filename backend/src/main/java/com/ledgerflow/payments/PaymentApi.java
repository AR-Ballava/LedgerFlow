package com.ledgerflow.payments;

import com.ledgerflow.Problem;
import com.ledgerflow.ledger.Ledger;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api")
public class PaymentApi {
    private final Ledger ledger;
    private final JdbcTemplate db;

    public PaymentApi(Ledger ledger, JdbcTemplate db) {
        this.ledger = ledger;
        this.db = db;
    }

    record Account(String name) {}
    record Funding(long account, String amount) {}
    record Transfer(long payer, long payee, String amount) {}
    record Receipt(String id) {}
    record Decision(Ledger.Outcome outcome) {}

    private BigDecimal money(String value) {
        if (value == null || !value.matches("[0-9]{1,16}(\\.[0-9]{1,2})?"))
            throw new Problem(400, "Enter an INR amount with up to two decimal places.");
        return new BigDecimal(value);
    }

    @PostMapping("/accounts")
    void open(@RequestBody Account a) { ledger.open(a.name); }

    @PostMapping("/funding")
    Receipt fund(@RequestHeader("Idempotency-Key") String key, @RequestBody Funding f) {
        return new Receipt(ledger.fund(key, f.account, money(f.amount)));
    }

    @PostMapping("/payments")
    Receipt pay(@RequestHeader("Idempotency-Key") String key, @RequestBody Transfer t) {
        return new Receipt(ledger.reserve(key, t.payer, t.payee, money(t.amount)));
    }

    @PostMapping("/payments/{id}/simulate")
    void simulate(@PathVariable UUID id, @RequestBody Decision d) {
        if (d.outcome == null) throw new Problem(400, "Select an outcome.");
        ledger.finish(id.toString(), d.outcome);
    }

    @GetMapping("/overview")
    @Transactional(readOnly = true)
    public Map<String, ?> overview(@RequestParam(defaultValue="0") int page,
                                   @RequestParam(defaultValue="false") boolean pending) {
        if (page < 0 || page > 100000) throw new Problem(400, "Invalid page.");
        return Map.of(
            "daily", db.queryForList("""
                SELECT CAST(DATE(posted_at) AS CHAR) AS day, CAST(SUM(amount) AS CHAR) AS volume
                FROM journal WHERE debit<>1 AND posted_at>=UTC_DATE()-INTERVAL 6 DAY
                GROUP BY CAST(DATE(posted_at) AS CHAR) ORDER BY day
                """),
            "accounts", db.queryForList("""
                SELECT id,name,CAST(balance AS CHAR) AS balance,CAST(reserved AS CHAR) AS reserved,
                       CAST(balance-reserved AS CHAR) AS available
                FROM accounts WHERE id>1 ORDER BY id
                """),
            "payments", db.queryForList("""
                SELECT id,payer,payee,CAST(amount AS CHAR) AS amount,state,
                       UNIX_TIMESTAMP(created_at) AS created
                FROM payments WHERE (?=0 OR state='PENDING')
                ORDER BY created_at DESC,id DESC LIMIT 100 OFFSET ?
                """, pending ? 1 : 0, page * 100),
            "journal", db.queryForList("""
                SELECT seq,operation_id AS id,debit,credit,CAST(amount AS CHAR) AS amount,
                       UNIX_TIMESTAMP(posted_at) AS posted FROM journal ORDER BY seq DESC LIMIT 100 OFFSET ?
                """, page * 100),
            "totals", db.queryForMap("""
                SELECT COUNT(*) AS payments, COUNT(CASE WHEN state='PENDING' THEN 1 END) AS pending,
                       CAST(COALESCE(SUM(CASE WHEN state='SETTLED' THEN amount END),0.00) AS CHAR) AS volume
                FROM payments
                """));
    }
}
