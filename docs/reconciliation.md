[LedgerFlow](../README.md) / Reconciliation

# When the settlement file disagrees

Suppose the merchant's statement lists ₹49.94 but the ledger posted ₹49.95. The journal can still balance perfectly. Reconciliation answers a different question from double-entry bookkeeping. **Do two independent records agree on what happened?**

## Reproduce a one-paisa difference

1. Settle a payment in the [local console](running.md). Copy its payment ID from **Journal**.
2. Open **Reconciliation**, select the UTC day of the posting and click **Export ledger CSV**.
3. Import the unmodified file with **Run comparison**. If the day's ledger has not changed, expect zero issues.
4. Change only the last digit of the amount for the copied ID. Import again. Open the report and compare the expected and actual values. The wallet balances stay the same.
5. Review **Report history**. Each upload creates a snapshot. Earlier reports retain their original comparison.

The export is useful for testing the comparison logic. For independent evidence, use a separate provider file. Comparing the ledger to its own export cannot reveal a posting missing from both.

## Which transactions count?

[ReportsApi.expected](../backend/src/main/java/com/ledgerflow/reconciliation/ReportsApi.java) reads the journal for the half-open UTC interval from midnight on the selected day through, but excluding, midnight on the next day. A payment started Monday and settled Tuesday belongs to Tuesday. Funding debits cash account 1 and is excluded. Pending and failed payments have no transfer posting.

```mermaid
flowchart TD
    J["UTC day of journal postings"] --> M["Expected amounts by payment ID"]
    F["UTF-8 provider CSV"] --> V{"Header, row and amount valid?"}
    V -->|No| X["Reject entire import"]
    V -->|Yes| C["Compare each row by ID and amount"]
    M --> C
    C --> U["Check expected IDs absent from file"]
    U --> S["Store counts and issues in a report"]
```

## A worked example

The following fictional ledger has four transfers on one day. IDs are shortened here and shown in full in the file.

| Payment ID prefix | Ledger amount |
| --- | ---: |
| `11111111` | ₹49.95 |
| `22222222` | ₹10.00 |
| `33333333` | ₹5.00 |
| `44444444` | ₹8.00 |

The provider sends five data rows.

```csv
payment_id,amount
11111111-1111-4111-8111-111111111111,49.94
22222222-2222-4222-8222-222222222222,10.00
22222222-2222-4222-8222-222222222222,10.00
55555555-5555-4555-8555-555555555555,2.00
44444444-4444-4444-8444-444444444444,8.0
```

**Expected result for this fixture** is five imported rows, one matched payment and four issues. A different ledger will produce a different report.

| Issue | Line | Explanation |
| --- | ---: | --- |
| `MISMATCH` | 2 | The first transfer is one paisa short in the file. |
| `DUPLICATE` | 4 | The second occurrence disqualifies the earlier match for `22222222`. |
| `MISSING_IN_LEDGER` | 5 | The ₹2.00 transfer is absent from the day's eligible journal rows. |
| `MISSING_IN_FILE` | — | The ₹5.00 journal transfer never appeared in the file. |

The final row matches because `8.0` and `8.00` have the same decimal value. An issue for an absent file row has no line number. The matched count measures unique, clean IDs. It cannot be computed by subtracting issues from imported rows in general.

## Algorithm and limits

[Settlement.compare](../backend/src/main/java/com/ledgerflow/reconciliation/Settlement.java) builds on a map of expected amounts. It tracks seen IDs and clean matches in separate sets. A repeated ID removes any earlier clean match and records a duplicate for that line. It then scans the expected IDs for missing rows. For `L` ledger transfers and `F` file rows, expected comparison time is O(L + F) and auxiliary space including issues is O(L + F).

| Input | Contract |
| --- | --- |
| Body | Raw UTF-8 `text/csv`, optional leading byte order mark, LF or CRLF line endings |
| Header | Exactly `payment_id,amount` |
| Fields | UUID-shaped ID and positive decimal INR amount with up to two places. Each field may be quoted. |
| Limits | 1 MiB request, 10,000 data rows and at most 10,000 eligible ledger postings per day |
| Invalid input | Malformed rows reject the entire upload. A header-only file represents an empty settlement. |

This parser intentionally accepts a narrow two-column format. Splitting a day into separate uploads would cause each file to flag the other file's rows as missing. Larger days need a staged import and a final comparison across all batches.

[Run the discrepancy tests](../backend/src/test/java/com/ledgerflow/SettlementTest.java) · [Report endpoints](api.md#activity-reports-and-health) · [Database schema](../backend/src/main/resources/db/migration/V3__reconciliation.sql)
