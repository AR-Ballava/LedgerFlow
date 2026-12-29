[LedgerFlow](../README.md) / HTTP API

# API reference

[OpenAPI 3.0.3](openapi.yaml) · [Executable examples](../scripts/examples.mjs) · [Local HTTP client](../scripts/client.mjs)

Import the YAML file into an OpenAPI-compatible client to explore the 15 operations, authentication schemes and schemas. The server defaults to loopback. Enter the operator token in the client's private bearer-auth settings. For callbacks, use the signing code below or the executable client because every request needs a fresh signature over the exact body.

Start [the local stack](running.md). The default origin is `http://127.0.0.1:8180`. All paths below are relative to that origin. Use TLS outside loopback. The hosted demo is browser-only.

## Run a complete exchange

With the local stack running, execute the [API examples](../scripts/examples.mjs) from the repository root. This script uses the operator token and signing secret from your local environment and makes requests only to loopback. Use a development database. Each run adds two wallets, one top-up, a settled payment, a failed payment and a report.

```sh
node --env-file=.env scripts/examples.mjs
```

| Phase | HTTP behavior the script checks |
| --- | --- |
| Connect | All three health routes return `UP`. Create wallets, read their IDs from the overview and fund the buyer. |
| Reserve | A repeated key returns the original ID. A changed amount and a separate overspend each return 409. |
| Finalize | Sign and repeat a settlement. Fail a second reservation through the simulator and verify the released balance. |
| Reconcile | Export CSV, change one amount by ₹0.01, submit the file and fetch the report through both history and ID. |
| Recover | Find the published event and request its replay. Expect 409 because only dead events can be replayed. The [outbox integration test](../backend/src/test/java/com/ledgerflow/OutboxTest.java) covers successful replay. |

For a shorter check with an unmodified settlement file, run the smoke client.

```sh
node --env-file=.env scripts/smoke.mjs
```

[Read the executable client](../scripts/smoke.mjs). It fetches the UI, checks anonymous access, creates two wallets, funds the buyer, submits a payment twice, signs the callback, validates balances and the journal, reconciles the CSV and waits for the activity event. It adds sample data. The IDs below are illustrative. Use the account IDs returned by your own overview.

For a read-only check that works in PowerShell and Bash, run the following from the repository root.

```sh
node --env-file=.env --input-type=module -e 'const r=await fetch("http://127.0.0.1:"+(process.env.APP_PORT||8180)+"/api/overview",{headers:{Authorization:"Bearer "+process.env.OPERATOR_TOKEN}}); console.log(r.status,(await r.json()).totals)'
```

## Request rules

- Operator requests carry `Authorization: Bearer <OPERATOR_TOKEN>`. [ApiGuard](../backend/src/main/java/com/ledgerflow/ApiGuard.java) accepts the provider callback through a separate signature check. Health probes and static UI assets are public.
- Send JSON with `Content-Type: application/json` except for CSV imports. Include `Content-Length` on POST, including zero for an empty body. The normal limit is 8 KiB. CSV imports allow 1 MiB.
- Use positive INR decimal strings with up to 16 digits before the decimal point and at most two after it. Use `"49.95"`. Commas, currency symbols and exponent notation are invalid.
- Funding and payment creation require `Idempotency-Key`. Use 8–96 ASCII letters, digits, periods, underscores, colons or hyphens. A random UUID works. Preserve it with the original intent until the result is known.
- Redis maintains 60-second counters by direct peer address and request category. The limits are 300 authenticated operator requests, 300 callbacks and 30 anonymous requests per window. Behind a proxy multiple users may share an address.

## Accounts and payments

[Payment controller](../backend/src/main/java/com/ledgerflow/payments/PaymentApi.java) · [Ledger service](../backend/src/main/java/com/ledgerflow/ledger/Ledger.java)

| Method | Path | Request | Successful response |
| --- | --- | --- | --- |
| GET | `/api/overview?page=0&pending=false` | Optional page and filter | 200 with `accounts`, `payments`, `journal`, `daily`, `totals` |
| POST | `/api/accounts` | `{"name":"Buyer"}` | 200, empty body. Read the overview to obtain the numeric ID. |
| POST | `/api/funding` | `{"account":2,"amount":"50.00"}` and key | 200 with the funding receipt UUID |
| POST | `/api/payments` | Two different wallet IDs, amount and key | 200 with the pending payment UUID |
| POST | `/api/payments/{id}/simulate` | `{"outcome":"SETTLED"}` or `{"outcome":"FAILED"}` | 200, empty body |
| POST | `/api/webhooks` | Signed raw JSON with `id` and `outcome` | 200, empty body |

Account names must be unique, nonblank, at most 80 characters and free of control characters. Account 1 is the internal cash account. The overview lists all wallets. It pages payments and journal pairs independently with the same zero-based page index, 100 each. The `pending` flag filters only payments. Totals cover the full payment table. Daily values are UTC dates with postings in the last seven calendar days. Transaction times are Unix seconds.

### Example payment

```http
POST /api/payments HTTP/1.1
Host: 127.0.0.1:8180
Authorization: Bearer <OPERATOR_TOKEN>
Idempotency-Key: buyer-order-019
Content-Type: application/json
Content-Length: 38

{"payer":2,"payee":3,"amount":"49.95"}
```

The receipt has the same shape for a new reservation and an identical retry.

```json
{"id":"bb386c85-0b8a-4e1f-b477-71153cfd44ad"}
```

If a timeout follows a successful commit, repeat the same body with the same key. The original ID comes back. Reusing that key for ₹49.94 returns 409. A new key can create another payment. A rolled-back request leaves no committed receipt. The current implementation has no receipt expiry policy.

### Signed callback

The callback sender computes a lowercase hexadecimal HMAC-SHA256 over the ASCII timestamp, one period and the exact JSON bytes. Use `X-Timestamp` for Unix seconds and `X-Signature` for the digest. The receiver accepts a five-minute window in either direction. The same outcome is safe to deliver again. The service rejects a conflicting terminal outcome.

The following Node.js function illustrates the signing step in the smoke script. Run it only in a trusted server-side process. The caller supplies a real pending payment ID.

```js
import { createHmac } from 'node:crypto'

function signedSettlement(id) {
  const time = String(Math.floor(Date.now() / 1000))
  const body = JSON.stringify({ id, outcome: 'SETTLED' })
  const signature = createHmac('sha256', process.env.WEBHOOK_SECRET)
    .update(time + '.' + body)
    .digest('hex')
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Timestamp': time,
      'X-Signature': signature
    },
    body
  }
}
```

Send the exact `body` returned by the function. Even one extra space changes the signed bytes. The signature authenticates the callback, while the locked payment state prevents repeated financial effects. [Verifier](../backend/src/main/java/com/ledgerflow/webhooks/Callbacks.java) · [Tamper and replay tests](../backend/src/test/java/com/ledgerflow/ApiTest.java)

## Activity, reports and health

| Method | Path | Response or action |
| --- | --- | --- |
| GET | `/api/events` | `recent` contains up to 100 published events, newest event ID first. `backlog` includes up to 100 unfinished events. |
| POST | `/api/events/{id}/replay` | An empty POST with the numeric outbox ID resets a dead event. Returns 200 or 409. |
| GET | `/api/reconciliation/export?day=2026-12-28` | UTF-8 CSV of that UTC day's settled transfers |
| POST | `/api/reconciliation?day=2026-12-28` | Raw `text/csv` body. Returns a new report with `id`, `day`, `rows`, `matched` and `issues`. |
| GET | `/api/reconciliation` | Latest 30 report summaries, including imported count and issue count |
| GET | `/api/reconciliation/{id}` | A stored report by report UUID |
| GET | `/actuator/health` | Aggregate service health |
| GET | `/actuator/health/liveness` | Application liveness |
| GET | `/actuator/health/readiness` | Readiness includes MySQL and Redis |

[Events controller](../backend/src/main/java/com/ledgerflow/outbox/EventsApi.java) · [Reports controller](../backend/src/main/java/com/ledgerflow/reconciliation/ReportsApi.java) · [Example CSV and results](reconciliation.md)

## Handling failures

Application errors use a `message` field. Framework-level validation and routing errors can have a different body. Check the HTTP status first.

| Status | Example | Client behavior |
| --- | --- | --- |
| 400 | Invalid amount, missing header, malformed CSV | Correct the request. |
| 401 | Missing token, stale timestamp or invalid signature | Verify credentials, clock and exact signed bytes. |
| 404 | Unknown wallet, payment or report | Confirm the correct environment and ID. |
| 409 | Duplicate wallet, key conflict, insufficient funds or conflicting outcome | Inspect state before starting a new operation. |
| 411 | No POST content length | Send a known-size payload. |
| 413 | Body or daily row limit exceeded | Check the file and day limits. Partial-day imports report missing rows. |
| 415 | Unsupported media type | Use JSON or raw CSV as appropriate. |
| 429 | Rate window exhausted | Respect `Retry-After: 60`. |
| 503 | Redis unavailable or transient database failure | Wait for recovery. Retry payment creation or funding with the original key. |

Only funding and reservation use the request-key table. A repeated report import creates another report. [Exception mapping](../backend/src/main/java/com/ledgerflow/Errors.java)
