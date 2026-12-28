package com.ledgerflow;

import com.ledgerflow.ledger.Ledger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import java.math.BigDecimal;
import java.util.UUID;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
abstract class Integration {
    @Autowired Ledger ledger;
    @Autowired JdbcTemplate db;

    String key() { return UUID.randomUUID().toString(); }

    long wallet() {
        String name = key();
        ledger.open(name);
        return db.queryForObject("SELECT id FROM accounts WHERE name=?", Long.class, name);
    }

    BigDecimal available(long id) {
        return db.queryForObject("SELECT balance-reserved FROM accounts WHERE id=?", BigDecimal.class, id);
    }
}
