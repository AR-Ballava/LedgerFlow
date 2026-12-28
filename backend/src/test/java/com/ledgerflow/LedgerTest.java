package com.ledgerflow;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import java.math.BigDecimal;
import java.util.List;
import java.util.concurrent.*;
import java.util.stream.IntStream;

import static com.ledgerflow.ledger.Ledger.Outcome.*;
import static org.assertj.core.api.Assertions.*;

class LedgerTest extends Integration {
    final BigDecimal ten = new BigDecimal("10.00");

    List<String> race(Callable<String> action) throws Exception {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var start = new CyclicBarrier(20);
            var jobs = IntStream.range(0,20).mapToObj(i -> pool.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                return action.call();
            })).toList();
            var results = new java.util.ArrayList<String>();
            for (var job : jobs) results.add(job.get(20, TimeUnit.SECONDS));
            return results;
        }
    }

    @Test void concurrentRetriesHaveOneReceipt() throws Exception {
        long a = wallet(), b = wallet();
        var k = key();
        assertThat(race(() -> ledger.fund(k, a, ten)).stream().distinct()).hasSize(1);
        assertThat(available(a)).isEqualByComparingTo(ten);
        assertThatThrownBy(() -> ledger.fund(k, b, ten)).isInstanceOf(Problem.class);
        assertThatThrownBy(() -> ledger.fund(key(), b, new BigDecimal("0.001"))).isInstanceOf(Problem.class);
    }

    @Test void concurrentHoldsCannotOverdrawAndFailuresReleaseFunds() throws Exception {
        long a = wallet(), b = wallet();
        ledger.fund(key(), a, ten);
        var results = race(() -> {
            try { return ledger.reserve(key(), a, b, BigDecimal.ONE); }
            catch (Problem e) {
                assertThat(e.getMessage()).contains("Insufficient");
                return "rejected";
            }
        });
        assertThat(results.stream().filter("rejected"::equals).count()).isEqualTo(10);
        assertThat(available(a)).isZero();
        results.stream().filter(id -> !id.equals("rejected")).forEach(id -> ledger.finish(id, FAILED));
        assertThat(available(a)).isEqualByComparingTo(ten);
        assertThat(available(b)).isZero();
    }

    @Test void settlementIsBalancedImmutableAndFinal() throws Exception {
        long a = wallet(), b = wallet();
        ledger.fund(key(), a, ten);
        var id = ledger.reserve(key(), a, b, new BigDecimal("9.99"));
        race(() -> { ledger.finish(id, SETTLED); return id; });
        assertThatThrownBy(() -> ledger.finish(id, FAILED)).isInstanceOf(Problem.class);
        assertThat(available(a)).isEqualByComparingTo("0.01");
        assertThat(available(b)).isEqualByComparingTo("9.99");
        assertThat(db.queryForObject("SELECT COUNT(*) FROM ledger_entries WHERE operation_id=?", Integer.class, id))
                .isEqualTo(2);
        assertThat(db.queryForObject("SELECT SUM(debit_amount-credit_amount) FROM ledger_entries", BigDecimal.class))
                .isZero();
        assertThatThrownBy(() -> db.update("DELETE FROM journal WHERE operation_id=?", id))
                .isInstanceOf(DataAccessException.class);
    }

    @Test void rollbackLeavesKeyReusable() {
        long a = wallet(), b = wallet();
        var k = key();
        assertThatThrownBy(() -> ledger.reserve(k, a, b, ten)).isInstanceOf(Problem.class);
        ledger.fund(key(), a, ten);
        ledger.reserve(k, a, b, ten);
        assertThat(available(a)).isZero();
    }
}
