package com.ledgerflow.ledger;

import com.ledgerflow.Problem;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.UUID;

@Service
@Transactional
public class Ledger {
    private static final long CASH = 1;
    private final JdbcTemplate db;

    public Ledger(JdbcTemplate db) {
        this.db = db;
    }

    public void open(String name) {
        if (name == null || name.isBlank() || name.length() > 80 || name.chars().anyMatch(Character::isISOControl))
            throw new Problem(400, "Enter an account name of 1 to 80 characters.");
        db.update("INSERT INTO accounts(name) VALUES (?)", name.strip());
    }

    public String fund(String key, long wallet, BigDecimal amount) {
        return create(key, CASH, wallet, amount);
    }

    public String reserve(String key, long payer, long payee, BigDecimal amount) {
        if (payer <= CASH) throw new Problem(400, "Invalid payer.");
        return create(key, payer, payee, amount);
    }

    private String create(String key, long from, long to, BigDecimal value) {
        if (key == null || !key.matches("[a-zA-Z0-9._:-]{8,96}"))
            throw new Problem(400, "Provide an Idempotency-Key of 8 to 96 characters.");
        if (from == to || to <= CASH) throw new Problem(400, "Select two different accounts.");
        if (value == null || value.signum() <= 0 || value.scale() > 2 || value.precision() - value.scale() > 16)
            throw new Problem(400, "Use a positive INR amount with at most two decimal places.");

        var amount = value.setScale(2);
        String payload = from + "/" + to + "/" + amount.toPlainString();
        String id = UUID.randomUUID().toString();
        // A competing insert waits for the first transaction to commit or roll back.
        db.update("""
                INSERT INTO requests VALUES (?, ?, ?)
                ON DUPLICATE KEY UPDATE request_key=request_key
                """, key, payload, id);
        String original = db.queryForObject(
                "SELECT operation_id,payload FROM requests WHERE request_key=? FOR UPDATE",
                (r, n) -> {
                    if (!payload.equals(r.getString(2)))
                        throw new Problem(409, "Idempotency key already used for a different request.");
                    return r.getString(1);
                }, key);
        if (!id.equals(original)) return original;

        lockPair(from, to);
        if (from == CASH) {
            post(id, from, to, amount);
        } else {
            if (db.update("""
                    UPDATE accounts SET reserved=reserved+?
                    WHERE id=? AND balance-reserved>=?
                    """, amount, from, amount) != 1)
                throw new Problem(409, "Insufficient available funds.");
            db.update("INSERT INTO payments(id,payer,payee,amount,state) VALUES (?,?,?,?,'PENDING')",
                    id, from, to, amount);
        }
        emit(id, from == CASH ? "FUNDED" : "PENDING");
        return id;
    }

    public enum Outcome { SETTLED, FAILED }

    public void finish(String id, Outcome outcome) {
        var rows = db.query("SELECT * FROM payments WHERE id=? FOR UPDATE", (r, n) ->
                new Payment(r.getLong("payer"), r.getLong("payee"), r.getBigDecimal("amount"),
                        r.getString("state")), id);
        if (rows.isEmpty()) throw new Problem(404, "Payment not found.");
        Payment p = rows.getFirst();
        if (p.state.equals(outcome.name())) return;
        if (!p.state.equals("PENDING")) throw new Problem(409, "Payment already finalized.");
        lockPair(p.payer, p.payee);
        db.update("UPDATE accounts SET reserved=reserved-? WHERE id=?", p.amount, p.payer);
        if (outcome == Outcome.SETTLED) post(id, p.payer, p.payee, p.amount);
        db.update("UPDATE payments SET state=? WHERE id=?", outcome.name(), id);
        emit(id, outcome.name());
    }

    private void emit(String id, String type) {
        db.update("INSERT INTO outbox(operation_id,event_type) VALUES (?,?)", id, type);
    }

    private record Payment(long payer, long payee, BigDecimal amount, String state) {}

    private void lockPair(long a, long b) {
        for (long id : new long[]{Math.min(a, b), Math.max(a, b)}) {
            if (db.queryForList("SELECT id FROM accounts WHERE id=? FOR UPDATE", Long.class, id).isEmpty())
                throw new Problem(404, "Account not found.");
        }
    }

    private void post(String id, long debit, long credit, BigDecimal amount) {
        db.update("INSERT INTO journal(operation_id,debit,credit,amount) VALUES (?,?,?,?)",
                id, debit, credit, amount);
        // The asset has a debit-normal balance. Wallet liabilities are credit-normal.
        db.update("UPDATE accounts SET balance=balance+? WHERE id=?",
                debit == CASH ? amount : amount.negate(), debit);
        db.update("UPDATE accounts SET balance=balance+? WHERE id=?", amount, credit);
    }
}
