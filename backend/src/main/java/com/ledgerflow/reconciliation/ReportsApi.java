package com.ledgerflow.reconciliation;

import com.ledgerflow.Problem;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.ObjectMapper;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;

@RestController
@RequestMapping("/api/reconciliation")
public class ReportsApi {
    private final JdbcTemplate db;
    private final ObjectMapper mapper;

    public ReportsApi(JdbcTemplate db, ObjectMapper mapper) {
        this.db = db;
        this.mapper = mapper;
    }

    // Sessions use UTC, including when the host runs in a different time zone.
    private Map<String, BigDecimal> expected(LocalDate day) {
        var result = new LinkedHashMap<String,BigDecimal>();
        db.query("""
            SELECT operation_id,amount FROM journal
            WHERE debit<>1 AND posted_at>=? AND posted_at<? ORDER BY posted_at,operation_id LIMIT 10001
            """, rs -> { result.put(rs.getString(1), rs.getBigDecimal(2)); }, day, day.plusDays(1));
        if (result.size() > Settlement.LIMIT) throw new Problem(413, "Day exceeds 10,000 payments.");
        return result;
    }

    @GetMapping(value="/export", produces="text/csv;charset=UTF-8")
    String export(@RequestParam LocalDate day) {
        var csv = new StringBuilder(Settlement.HEADER).append("\r\n");
        expected(day).forEach((id, amount) -> csv.append(id).append(',').append(amount.toPlainString()).append("\r\n"));
        return csv.toString();
    }

    @PostMapping(consumes="text/csv")
    @Transactional
    public Settlement.Report reconcile(@RequestParam LocalDate day, @RequestBody byte[] file) {
        var report = Settlement.compare(day, new String(file, StandardCharsets.UTF_8), expected(day));
        db.update("""
            INSERT INTO settlement_reports(id,settlement_day,row_count,matched,issue_count,report)
            VALUES (?,?,?,?,?,?)
            """, report.id().toString(), day, report.rows(), report.matched(), report.issues().size(),
                mapper.writeValueAsString(report));
        return report;
    }

    @GetMapping
    List<Map<String,Object>> history() {
        return db.queryForList("""
                SELECT id,CAST(settlement_day AS CHAR) AS day,row_count AS imported,matched,issue_count AS issues,
                       UNIX_TIMESTAMP(created_at) AS created FROM settlement_reports ORDER BY created_at DESC LIMIT 30
                """);
    }

    @GetMapping(value="/{id}", produces="application/json")
    String report(@PathVariable UUID id) {
        return db.queryForList("SELECT report FROM settlement_reports WHERE id=?", String.class, id.toString())
                .stream().findFirst().orElseThrow(() -> new Problem(404, "Report not found."));
    }
}
