package com.ledgerflow.reconciliation;

import com.ledgerflow.Problem;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import java.util.regex.Pattern;

public final class Settlement {
    private Settlement() {}
    public static final int LIMIT = 10000;
    public static final String HEADER = "payment_id,amount";
    private static final Pattern ROW = Pattern.compile(
            "\"?([a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})\"?,\"?([0-9]{1,16}(?:\\.[0-9]{1,2})?)\"?");

    public record Issue(String type, String id, Integer line, String expected, String actual) {}
    public record Report(UUID id, LocalDate day, int rows, int matched, List<Issue> issues) {}

    public static Report compare(LocalDate day, String csv, Map<String, BigDecimal> expected) {
        var lines = csv.replaceFirst("^\\uFEFF", "").lines().iterator();
        if (!lines.hasNext() || !HEADER.equals(lines.next()))
            throw new Problem(400, "Expected CSV header payment_id,amount");
        var seen = new HashSet<String>();
        var matched = new HashSet<String>();
        var issues = new ArrayList<Issue>();
        int rows = 0;
        while (lines.hasNext()) {
            if (++rows > LIMIT) throw new Problem(413, "Maximum 10,000 rows per day.");
            int line = rows + 1;
            String row = lines.next();
            var m = ROW.matcher(row);
            if (!m.matches() || !balancedQuotes(row))
                throw new Problem(400, "Invalid payment ID or amount at line " + line);
            String id = m.group(1).toLowerCase(Locale.ROOT);
            BigDecimal value = new BigDecimal(m.group(2)).setScale(2);
            if (value.signum() <= 0) throw new Problem(400, "Non-positive amount at line " + line);
            BigDecimal amount = expected.get(id);
            String target = amount == null ? null : amount.toPlainString();
            String actual = value.toPlainString();
            if (!seen.add(id)) {
                matched.remove(id);
                issues.add(new Issue("DUPLICATE", id, line, target, actual));
            } else if (amount == null) {
                issues.add(new Issue("MISSING_IN_LEDGER", id, line, null, actual));
            } else if (amount.compareTo(value) != 0) {
                issues.add(new Issue("MISMATCH", id, line, target, actual));
            } else {
                matched.add(id);
            }
        }
        expected.forEach((id, amount) -> {
            if (!seen.contains(id))
                issues.add(new Issue("MISSING_IN_FILE", id, null, amount.toPlainString(), null));
        });
        return new Report(UUID.randomUUID(), day, rows, matched.size(), List.copyOf(issues));
    }

    private static boolean balancedQuotes(String row) {
        for (String field : row.split(",")) {
            if (field.startsWith("\"") != field.endsWith("\"")) return false;
        }
        return true;
    }
}
