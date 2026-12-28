# LedgerFlow

An INR payment sandbox using Java 21, Spring Boot, MySQL 8.4 and React. All funds are fictional.

## Verify the ledger

With Docker Compose, Maven 3.9, JDK 21 and Node 22.12+ installed, run

```sh
docker compose -f compose.test.yaml up -d --wait
mvn -B -ntp -f backend/pom.xml verify
docker compose -f compose.test.yaml down
cd frontend
npm ci
npm run build
```

Tests use disposable MySQL and Redis instances on loopback ports 33316 and 36379. The MySQL test data directory is in memory. The test profile is exclusively for the test suite.

## Accounting model

Wallets are credit-normal liabilities. A sandbox top-up debits cash and credits a wallet. A pending transfer reserves available funds. Settlement releases the hold, debits the sender and credits the recipient in one transaction. Failure only releases the hold. A terminal payment cannot change state.

Every journal row stores one positive decimal amount and two different accounts. The `ledger_entries` view expands each row into equal legs. Database triggers reject journal updates and deletes. Requests use unique binary keys bound to canonical amounts and account IDs. Concurrent writes acquire both account locks in ascending ID order.

## Operator API

Use `Authorization: Bearer <OPERATOR_TOKEN>` over TLS. This is one trusted sandbox operator with access to all accounts. Use separate random values of at least 32 characters for `OPERATOR_TOKEN` and `WEBHOOK_SECRET`. Never put secrets in a frontend build. Redis enforces a 60-second request window per source address and category. Database writes fail closed when the gate is unavailable.

| Method and path | Body or result |
|---|---|
| GET /api/overview | Wallet balances, all-time totals, latest 100 payments and postings |
| POST /api/accounts | `{"name":"Merchant"}` |
| POST /api/funding | `{"account":2,"amount":"2500.00"}` |
| POST /api/payments | `{"payer":2,"payee":3,"amount":"425.50"}` |
| POST /api/payments/{id}/simulate | `{"outcome":"SETTLED"}` or `{"outcome":"FAILED"}` |
| GET /api/events | Latest 100 published events and up to 100 unfinished events |
| POST /api/events/{id}/replay | Replay a dead event |

Funding and payment creation require an `Idempotency-Key` header (8–96 ASCII letters, digits, dots, colons, hyphens or underscores). Reuse it with the same request after network errors. A changed payload returns 409. Send JSON with Content-Length and a maximum size of 8 KiB.

### Provider callback

`POST /api/webhooks` accepts JSON such as `{"id":"<payment UUID>","outcome":"SETTLED"}`. Use Unix seconds in `X-Timestamp`. Set `X-Signature` to the hex HMAC-SHA256 of timestamp, a period and the original body bytes using the webhook secret. The time window is ±300 seconds. Duplicate outcomes are no-ops and conflicting outcomes return 409. The simulator is a separate operator-only sandbox shortcut.

### Recovery

Every funding, reservation or finalization appends an event in the same transaction. Worker instances claim due events via `FOR UPDATE SKIP LOCKED`. A random lease token fences stale owners after 30 seconds. Publication writes a local activity projection and acknowledges the event atomically. Failed attempts back off exponentially. After eight processing failures the operator can investigate and replay. A process crash leaves the lease to expire. This sink is local to MySQL.

## Daily settlement

Select the **UTC posting day**. `GET /api/reconciliation/export?day=YYYY-MM-DD` downloads settled transfers for that day, excluding top-ups, pending holds and failures. Use this export as a sandbox fixture. For an independent check obtain a separate provider file.

Send UTF-8 CSV as the raw body of `POST /api/reconciliation?day=YYYY-MM-DD` with `Content-Type: text/csv`. The header must be `payment_id,amount`. Supply UUIDs and positive INR amounts with up to two decimals, optionally quoting individual fields. The limits are 1 MiB and 10,000 rows. A header-only file is an empty settlement. Malformed input aborts the import.

Reports distinguish duplicates, missing ledger postings, missing file rows and amount mismatches. Duplicate IDs never count as matched. Reports are snapshots and do not modify balances. Review the latest 30 via `GET /api/reconciliation` and retrieve an individual report via `GET /api/reconciliation/{id}`.
