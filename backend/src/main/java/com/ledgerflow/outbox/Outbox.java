package com.ledgerflow.outbox;

import com.ledgerflow.Problem;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import java.util.*;

@Service
public class Outbox {
    private final JdbcTemplate db;

    public Outbox(JdbcTemplate db) { this.db = db; }

    public record Job(long id, int attempts, String token) {}

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Optional<Job> claim() {
        String token = UUID.randomUUID().toString();
        var jobs = db.query("""
                SELECT id,attempts FROM outbox
                WHERE due <= CURRENT_TIMESTAMP(6) ORDER BY due,id LIMIT 1 FOR UPDATE SKIP LOCKED
                """, (rs,n) -> new Job(rs.getLong(1), rs.getInt(2)+1, token));
        if (jobs.isEmpty()) return Optional.empty();
        Job job = jobs.getFirst();
        db.update("""
                UPDATE outbox SET status='LEASED', lease=?, attempts=?,
                    due=TIMESTAMPADD(SECOND,30,CURRENT_TIMESTAMP(6)) WHERE id=?
                """, token, job.attempts, job.id);
        return Optional.of(job);
    }

    // The local activity projection and acknowledgement commit together.
    @Transactional
    public boolean publish(Job job) {
        if (db.update("""
                UPDATE outbox SET status='DONE', due=NULL, lease=NULL
                WHERE id=? AND lease=? AND due>CURRENT_TIMESTAMP(6)
                """, job.id, job.token) == 0) return false;
        db.update("""
                INSERT INTO activity(event_id,operation_id,event_type,occurred_at)
                SELECT id,operation_id,event_type,created_at FROM outbox WHERE id=?
                """, job.id);
        return true;
    }

    public void retry(Job job) {
        int seconds = 1 << Math.min(10, job.attempts);
        db.update("""
                UPDATE outbox SET lease=NULL, status=IF(attempts>=8,'DEAD','READY'),
                    due=IF(attempts>=8,NULL,TIMESTAMPADD(SECOND,?,CURRENT_TIMESTAMP(6)))
                WHERE id=? AND lease=? AND due>CURRENT_TIMESTAMP(6)
                """, seconds, job.id, job.token);
    }

    public void replay(long id) {
        if (db.update("""
                UPDATE outbox SET attempts=0,status='READY',due=CURRENT_TIMESTAMP(6)
                WHERE id=? AND status='DEAD'
                """, id) == 0) throw new Problem(409, "Only dead events can be replayed.");
    }
}
