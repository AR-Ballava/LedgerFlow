package com.ledgerflow;

import com.ledgerflow.outbox.Outbox;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;
import java.math.BigDecimal;
import java.util.concurrent.CompletableFuture;
import static org.assertj.core.api.Assertions.*;

class OutboxTest extends Integration {
    @Autowired Outbox outbox;
    @Autowired TransactionTemplate tx;

    long event() {
        String op = ledger.fund(key(), wallet(), BigDecimal.ONE);
        db.update("UPDATE outbox SET due='2001-01-01' WHERE operation_id=?", op);
        return db.queryForObject("SELECT id FROM outbox WHERE operation_id=?", Long.class, op);
    }

    @Test void lockedRowsAreSkippedAndStaleWorkersFenced() {
        long first = event(), second = event();
        tx.executeWithoutResult(s -> {
            db.queryForObject("SELECT id FROM outbox WHERE id=? FOR UPDATE", Long.class, first);
            var next = CompletableFuture.supplyAsync(() -> outbox.claim().orElseThrow()).join();
            assertThat(next.id()).isEqualTo(second);
            CompletableFuture.runAsync(() -> outbox.publish(next)).join();
        });
        var stale = outbox.claim().orElseThrow();
        assertThat(stale.id()).isEqualTo(first);
        db.update("UPDATE outbox SET due='2001-01-01' WHERE id=?", first);
        var newOwner = outbox.claim().orElseThrow();
        assertThat(newOwner.id()).isEqualTo(first);
        assertThat(outbox.publish(stale)).isFalse();
        assertThat(outbox.publish(newOwner)).isTrue();
        assertThat(outbox.publish(newOwner)).isFalse();
        assertThat(db.queryForObject("SELECT COUNT(*) FROM activity WHERE event_id=?", Integer.class, first)).isOne();
    }

    @Test void retriesBackOffAndEventuallyRequireReplay() {
        long id = event();
        for (int i=1; i<=8; i++) {
            db.update("UPDATE outbox SET due='2001-01-01' WHERE id=?", id);
            var job = outbox.claim().orElseThrow();
            assertThat(job.id()).isEqualTo(id);
            outbox.retry(job);
            if (i<8) assertThat(db.queryForObject(
                    "SELECT due>CURRENT_TIMESTAMP(6) FROM outbox WHERE id=?", Boolean.class, id)).isTrue();
        }
        assertThat(db.queryForObject("SELECT status FROM outbox WHERE id=?", String.class, id)).isEqualTo("DEAD");
        outbox.replay(id);
        assertThat(db.queryForObject("SELECT attempts FROM outbox WHERE id=?", Integer.class, id)).isZero();
    }
}
