package com.ledgerflow;

import com.ledgerflow.reconciliation.Settlement;
import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

class SettlementTest {
    private final LocalDate day = LocalDate.of(2026,1,1);
    private String id() { return UUID.randomUUID().toString(); }

    @Test void identifiesEachDiscrepancyWithoutDoubleCounting() {
        String a=id(), b=id(), c=id(), d=id();
        var ledger = Map.of(a, BigDecimal.ONE, b, BigDecimal.TEN, c, BigDecimal.ONE, d, BigDecimal.ONE);
        String csv = "\uFEFFpayment_id,amount\r\n" + a + ",1\r\n" + a + ",1.00\r\n" +
                b + ",9.99\r\n" + id() + ",1.00\r\n\"" + d + "\",\"1.0\"\r\n";
        var report = Settlement.compare(day, csv, ledger);
        assertThat(report.rows()).isEqualTo(5);
        assertThat(report.matched()).isOne();
        assertThat(report.issues()).extracting(Settlement.Issue::type)
                .containsExactly("DUPLICATE", "MISMATCH", "MISSING_IN_LEDGER", "MISSING_IN_FILE");
    }

    @Test void invalidRowsCannotProducePartialReports() {
        for (var amount : List.of("-1","0","1.999","1e3","1,0","=1+2","\"10","")) {
            String csv = Settlement.HEADER + "\n" + id() + "," + amount;
            assertThatThrownBy(() -> Settlement.compare(day, csv, Map.of())).isInstanceOf(Problem.class);
        }
    }
}
