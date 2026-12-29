[LedgerFlow](../README.md) / Service boundaries

# How the application is assembled

LedgerFlow is a modular Spring Boot application. Docker starts **three services** called `app`, `mysql` and `redis`. The API, reconciliation engine and worker share one JVM and one database. These are modules with distinct responsibilities. Splitting them into independently deployed microservices would change the transaction guarantees described below.

## Deployment map

```mermaid
flowchart TB
    Browser["Browser"] -->|HTTP 8180| Guard
    Sender["Signed callback sender"] -->|POST /api/webhooks| Guard
    subgraph App["app · Java 21"]
        Guard["Static assets and API guard"]
        Guard --> Pay["Payment API"]
        Guard --> Hook["Callback verifier"]
        Pay --> Core["Ledger"]
        Hook --> Core
        Guard --> Report["Settlement reports"]
        Guard --> Feed["Activity API"]
        Worker["Scheduled worker"] --> Queue["Outbox"]
        Feed --> Queue
    end
    Guard -->|Request counts| R[("redis")]
    Core -->|Money and event intent| DB[("mysql")]
    Queue -->|Claims and activity| DB
    Report -->|Compare and store| DB
    Feed -->|Read feed| DB
```

The public demo has a shorter path. React calls an in-memory model in the browser. Use connected mode to observe SQL transactions, authentication, rate limiting and outbox processing.

## Build the services in dependency order

### 1. Storage and migrations

1. Start MySQL 8.4 with a dedicated database and a named volume. [Compose](../compose.yaml) waits for an authenticated query to succeed.
2. Set the application database connection to UTC. [Spring configuration](../backend/src/main/resources/application.yml) initializes each pooled connection with the UTC session time zone.
3. Apply Flyway [V1](../backend/src/main/resources/db/migration/V1__ledger.sql) for accounts, request keys, payments, journal and the journal view. Seed cash at ID 1. Apply [V2](../backend/src/main/resources/db/migration/V2__outbox.sql) for event processing and [V3](../backend/src/main/resources/db/migration/V3__reconciliation.sql) for reports.
4. Verify wallet balances and pending holds with [the read-only checks](checks.sql). A fresh database returns no discrepancies.

**Boundary.** MySQL is authoritative for money and retry receipts. Restoring only the Redis database could never reconstruct a wallet.

### 2. Redis and access control

1. Start Redis 7.4 on the internal network and wait for `PING`. Spring connects with `StringRedisTemplate`.
2. In [ApiGuard](../backend/src/main/java/com/ledgerflow/ApiGuard.java), classify each request as callback, operator or anonymous and include the direct peer address in its rate key. Compare the operator bearer token with the configured value. Signed callback verification happens separately.
3. Execute `INCR` and, on the first request, `EXPIRE 60` in one Lua script. A crash between two separate client commands could otherwise leave a counter without an expiry. The window starts with the first request. It does not slide on subsequent hits.
4. Reject requests over the limit with 429 and `Retry-After: 60`. A Redis data access failure returns 503 for guarded requests. Health probes remain accessible.

**Boundary.** Each operator and callback bucket allows 300 requests per window. Anonymous buckets allow 30. Multiple people behind one proxy may share a bucket. Losing a counter can reset a rate window, while committed receipts and payment locks remain in MySQL.

### 3. Wallet, payment and ledger module

1. Map HTTP input to records in [PaymentApi](../backend/src/main/java/com/ledgerflow/payments/PaymentApi.java). Parse decimal amount strings and reject excess precision.
2. Open unique wallet names through [Ledger](../backend/src/main/java/com/ledgerflow/ledger/Ledger.java). Funding uses the same operation creation path as reservations, with cash as the source.
3. Insert or lock the key receipt, compare the normalized payload and acquire account locks in ascending order. Check spending power at update time. Insert the pending payment and event in the same transaction.
4. Read the receipt on a retry. A rejected reservation rolls back the new receipt. A different payload under a committed key returns 409.
5. Release the hold at finalization. Only a settlement inserts the paired posting and changes both balances. Validate the race with [LedgerTest](../backend/src/test/java/com/ledgerflow/LedgerTest.java).

**Boundary.** Both affected wallets and the journal must change together. Independently committing a debit service and a credit service would introduce a failure point between the legs.

### 4. Callback module

1. Give the callback sender a separate secret. It signs the timestamp, period and original JSON bytes with HMAC-SHA256.
2. Validate the timestamp and signature before decoding the event in [Callbacks](../backend/src/main/java/com/ledgerflow/webhooks/Callbacks.java).
3. Call `Ledger.finish`. The payment lock resolves races between an authenticated simulation and a valid callback. Repeating the same terminal state has no further financial effect.
4. Exercise the changed-body, stale-time and duplicate-callback cases in [ApiTest](../backend/src/test/java/com/ledgerflow/ApiTest.java).

**Boundary.** A signature controls who can send a callback. It does not make the operation unique. The ledger still checks the current payment state.

### 5. Activity worker and retry handling

1. Record each business event in the outbox within the payment transaction. Use the operation ID and type as a unique pair.
2. [Worker](../backend/src/main/java/com/ledgerflow/outbox/Worker.java) asks [Outbox](../backend/src/main/java/com/ledgerflow/outbox/Outbox.java) for one due row. The claim runs in a short transaction with `SKIP LOCKED` and gives the claimant a 30-second lease.
3. A successful publish records the activity and acknowledges the outbox row atomically. A stale lease token cannot acknowledge another worker's event.
4. If processing throws, schedule another attempt with increasing delays. A crashed process cannot execute that handler, so another claim becomes possible after expiry. See [the exact schedule and state diagram](architecture.md#activity-and-crash-recovery).
5. Expose recent events and the unfinished backlog through [EventsApi](../backend/src/main/java/com/ledgerflow/outbox/EventsApi.java). Replay is limited to dead events. Exercise the competing claim in [OutboxTest](../backend/src/test/java/com/ledgerflow/OutboxTest.java).

**Boundary.** One scheduler runs per application instance. The tests use competing database transactions and simulate expiry. A multi-host failover exercise remains future work.

### 6. Reconciliation module

1. Query posted transfers in a half-open UTC day from [ReportsApi](../backend/src/main/java/com/ledgerflow/reconciliation/ReportsApi.java). Exclude cash funding.
2. Feed that map and the uploaded CSV into [Settlement.compare](../backend/src/main/java/com/ledgerflow/reconciliation/Settlement.java). Compare exact amounts, track seen IDs and remove duplicate IDs from the clean match count.
3. Save a report containing counts and JSON issues only after the input validates. Leave the original journal untouched.
4. Reproduce [the five-row example](reconciliation.md#a-worked-example) or run [SettlementTest](../backend/src/test/java/com/ledgerflow/SettlementTest.java).

**Boundary.** A report describes a comparison at one point in time. A later payment can change the result of a new comparison for the same day.

### 7. Console and packaging

1. [React](../frontend/src/main.jsx) selects the browser demo or authenticated request function. [Dashboard](../frontend/src/Dashboard.jsx) renders wallets, payment status and reconciliation views.
2. [Vite](../frontend/vite.config.js) proxies local development traffic to the Docker application. In the release image the UI and API use the same origin.
3. [The Dockerfile](../Dockerfile) builds the UI, copies it into Spring static resources, packages the JAR, and runs it in a Java runtime image as a non-root user.
4. Run [the examples](../scripts/examples.mjs) against the packaged stack to follow a reservation, retry, settlement, failure, report and event.

## When would Kafka or a circuit breaker help?

Neither is a runtime dependency in LedgerFlow. These are design alternatives for changes in requirements.

### Kafka for independent consumers

The current feed has a single destination in the same database. Kafka would become a candidate if an external analytics service and a notification service needed independent consumption and replay. Its retained log lets different consumer groups read the same events at their own pace. Within a group, partitions divide the work.

```mermaid
flowchart LR
    subgraph Proposed["Possible future integration"]
        Relay["Outbox relay"] -->|Key by payment ID| Topic["Kafka topic"]
        Topic --> G1["Analytics consumer group"]
        Topic --> G2["Notification consumer group"]
    end
```

A relay would send the event and acknowledge its outbox row after broker confirmation. A crash between those actions can cause a duplicate send. Preserve a stable event ID, deduplicate at the consumer and commit the consumer offset after the durable effect. Partitioning by payment ID keeps related messages in one partition. If publishers can send later states first, the application must also enforce sequencing or check state versions. Kafka cannot retroactively fix an out-of-order publication.

The extra infrastructure, consumer lag, schema compatibility and replay policy would need operational ownership. Today one MySQL transaction can cover the local feed and acknowledgement.

### Circuit breaker for a failing external destination

The existing worker retries individual jobs. If delivery later depends on a remote service, thousands of independent retries can keep hitting the same unhealthy host. A circuit breaker would share a failure decision across requests to that destination.

| State | Behavior in that hypothetical sender |
| --- | --- |
| Closed | Execute calls with a timeout. Track recent failures and slow responses. |
| Open | Stop calls temporarily. Keep events durable and schedule them for later delivery. |
| Half-open | Allow a small number of probes. Close after recovery or reopen on renewed failures. |

Use bounded retries with jitter for transient failures, stable delivery IDs to protect the receiver, and a dead-event path for permanent failures. A breaker protects the destination. The outbox preserves the work. Neither should authorize spending when a balance cannot be verified.

[Transaction diagrams](architecture.md) · [API](api.md) · [Operations](operations.md)
