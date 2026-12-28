package com.ledgerflow.outbox;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
@RequestMapping("/api/events")
class EventsApi {
    private final JdbcTemplate db;
    private final Outbox outbox;

    EventsApi(JdbcTemplate db, Outbox outbox) {
        this.db = db;
        this.outbox = outbox;
    }

    @GetMapping
    Map<String,?> events() {
        return Map.of("recent", db.queryForList("""
                SELECT event_id AS id, operation_id AS reference, event_type AS type,
                       UNIX_TIMESTAMP(occurred_at) AS occurred FROM activity ORDER BY event_id DESC LIMIT 100
                """), "backlog", db.queryForList("""
                SELECT id,operation_id AS reference,event_type AS type,status,attempts
                FROM outbox WHERE status<>'DONE' ORDER BY status DESC,id LIMIT 100
                """));
    }

    @PostMapping("/{id}/replay")
    void replay(@PathVariable long id) { outbox.replay(id); }
}
