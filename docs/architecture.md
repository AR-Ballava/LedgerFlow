[LedgerFlow](../README.md) / Architecture

# Where the money changes hands

A payment has two milestones. First the buyer loses the ability to spend the reserved amount. Later the merchant receives it. Keeping these moments separate lets the application wait for a provider without holding a database transaction open.

## The books

The ledger records the platform's point of view. Cash is an asset. A wallet balance is a liability because the platform owes that money to the wallet holder. A debit increases cash and reduces a wallet liability. A credit increases a wallet liability.

| Operation | Debit | Credit | Amount |
| --- | --- | --- | ---: |
| Add funds | Sandbox cash | Buyer wallet | ₹50.00 |
| Settle a transfer | Buyer wallet | Merchant wallet | ₹49.95 |

After both postings, cash is ₹50 and the two wallet balances total ₹0.05 + ₹49.95 = ₹50. **The sum of debits is ₹99.95.** That figure counts both operations. The dashboard's settled volume is only ₹49.95 because it excludes funding.

A reservation changes `accounts.reserved` without creating a posting. Three checks explain the design.

- **Available funds** equal `balance - reserved`. MySQL checks that `0 ≤ reserved ≤ balance`.
- **Book balance** equals credits minus debits for each wallet and debits minus credits for cash. The service maintains a stored balance so a spending decision needs one account row. [Audit queries](checks.sql) recompute balances from history.
- **A balanced posting** has one positive amount and two distinct accounts. The [schema](../backend/src/main/resources/db/migration/V1__ledger.sql) stores these together. The `ledger_entries` view expands the pair into two rows. Triggers reject updates and deletes on `journal`.

A paired row makes an unequal debit and credit impossible within that row. It still allows the wrong account or amount to be selected by application code. Compare postings to payments and to independent settlement data. A future payment with a fee split across three accounts would need a multi-leg journal design or explicitly linked pairs.

Money enters the API as decimal text. [PaymentApi.money](../backend/src/main/java/com/ledgerflow/payments/PaymentApi.java) checks its format, [Ledger.create](../backend/src/main/java/com/ledgerflow/ledger/Ledger.java) normalizes it to two places with `BigDecimal`, and MySQL uses `DECIMAL(18,2)` for individual amounts and `DECIMAL(20,2)` for balances. The overview returns money as strings. No floating-point rounding is needed to reserve or post funds.

## Payment lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING: Reserve available funds
    PENDING --> SETTLED: Release hold and post both legs
    PENDING --> FAILED: Release hold
    SETTLED --> SETTLED: Repeat settlement, no change
    FAILED --> FAILED: Repeat failure, no change
```

A conflicting terminal outcome returns HTTP 409. There is no automatic expiry for a pending payment. The **30-second lease** belongs to an outbox event. It never releases a buyer's funds. An operator must investigate a missing callback before using the simulator.

## One request, two transactions

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant A as Spring API
    participant D as MySQL
    participant P as Callback sender
    C->>A: Reserve 49.95 with key K
    A->>D: Insert or lock receipt K
    alt Same key and same normalized payload
        D-->>A: Existing operation ID
        A-->>C: Original receipt
    else New request
        A->>D: Lock both wallets in ID order
        A->>D: Increase reserved if funds suffice
        A->>D: Insert PENDING payment and event
        A->>D: Commit reservation
        A-->>C: Payment ID
    end
    P->>A: Signed SETTLED callback
    A->>A: Check timestamp and original bytes
    A->>D: Lock payment and inspect state
    A->>D: Lock wallets and release hold
    A->>D: Insert paired posting and update balances
    A->>D: Set SETTLED and insert event
    A->>D: Commit settlement
    A-->>P: HTTP 200
```

The diagram follows an accepted payment and its possible retry. The service never waits for a callback while holding the first transaction's locks. A failure at any write inside either transaction rolls back that transaction. A failed settlement leaves the previously committed reservation intact.

**Why both a receipt and a payment lock?** A client can retry creation before it knows a payment ID. The request key identifies that operation. Once the ID exists, two independent callbacks can race. Locking the payment row makes each callback observe the outcome chosen by the previous owner.

### Two different concurrency problems

**Same intent, same key.** The binary primary key on `requests.request_key` is global across funding and payments. The first transaction inserts a candidate operation UUID. A competing insert waits on the key. The service then locks the receipt and compares `from/to/amount`. Inputs `49.9` and `49.90` normalize to the same amount. A different payload returns 409. If the first transaction rolls back, its key can be used again. A new key represents a new intent even if the amount is identical.

**Different intents, same money.** Suppose two payments each request ₹7 from a wallet with ₹10. Each has a different key. Both would pass a check based on an unlocked read of the original balance.

| Time | Transaction A | Transaction B |
| --- | --- | --- |
| 1 | Locks the participating accounts | Waits for the shared wallet |
| 2 | Reserves ₹7 and commits | Acquires the wallet lock |
| 3 | Returns the receipt | Sees ₹3 available, updates zero rows and rolls back |

The guarded update in [Ledger.java](../backend/src/main/java/com/ledgerflow/ledger/Ledger.java) is the spending decision.

```sql
UPDATE accounts
SET reserved = reserved + ?
WHERE id = ? AND balance - reserved >= ?
```

The service requires one affected row. It locks the smaller account ID first in both directions, so A → B and B → A acquire wallet locks in the same order. This reduces deadlock risk. Other lock conflicts remain possible. A transient error should be retried with the original key.

The trade-off is contention. Two payments into a popular merchant wallet can wait on that wallet even while reserving. All top-ups also share the cash account. Measure lock waits before increasing worker or connection counts.

## Data model

```mermaid
erDiagram
    ACCOUNTS ||--o{ PAYMENTS : pays
    ACCOUNTS ||--o{ PAYMENTS : receives
    ACCOUNTS ||--o{ JOURNAL : debited
    ACCOUNTS ||--o{ JOURNAL : credited
    REQUESTS ||..o| PAYMENTS : creates
    REQUESTS ||..o| JOURNAL : identifies
    REQUESTS ||..|{ OUTBOX : emits
    OUTBOX ||..o| ACTIVITY : publishes
    ACCOUNTS {
        bigint id PK
        varchar name UK
        enum kind
        decimal balance
        decimal reserved
    }
    REQUESTS {
        varbinary request_key PK
        varbinary payload
        char operation_id UK
    }
    PAYMENTS {
        char id PK
        bigint payer FK
        bigint payee FK
        decimal amount
        enum state
    }
    JOURNAL {
        bigint seq PK
        char operation_id UK
        bigint debit FK
        bigint credit FK
        decimal amount
        timestamp posted_at
    }
    OUTBOX {
        bigint id PK
        char operation_id
        varchar event_type
        enum status
        timestamp due
        char lease
        int attempts
    }
    ACTIVITY {
        bigint event_id PK
        char operation_id
        varchar event_type
        timestamp occurred_at
        timestamp published_at
    }
    SETTLEMENT_REPORTS {
        char id PK
        date settlement_day
        int row_count
        int matched
        int issue_count
        json report
    }
```

Solid lines show the account foreign keys. Dashed lines show application-level associations. Follow the same UUID from `requests.operation_id` to `payments.id`, `journal.operation_id` and `outbox.operation_id`. A funding operation skips `payments`. A failed payment has no journal posting. A report stores a JSON snapshot for a day and may refer to IDs the local ledger has never seen.

Flyway applies [V1](../backend/src/main/resources/db/migration/V1__ledger.sql), [V2](../backend/src/main/resources/db/migration/V2__outbox.sql) and [V3](../backend/src/main/resources/db/migration/V3__reconciliation.sql) at startup. The journal index starts with `posted_at` for daily comparisons. The outbox index starts with `due` and then `id` for claiming work. Give a new schema change its own migration.

## Activity and crash recovery

A payment can commit just before the application stops. Sending an event after commit would leave a gap. [Ledger.emit](../backend/src/main/java/com/ledgerflow/ledger/Ledger.java) writes the event in the same transaction as the business change. The [worker](../backend/src/main/java/com/ledgerflow/outbox/Worker.java) later populates the activity feed.

```mermaid
flowchart TD
    A["Committed event"] --> B["READY"]
    B -->|Claim due row| C["LEASED for 30 seconds"]
    C -->|Valid token and lease| D["Insert activity and mark DONE atomically"]
    C -->|Worker disappears| E["Lease expires"]
    E -->|Claim again| C
    C -->|Processing error| F{"Attempt 8 or later?"}
    F -->|No| G["Delay next attempt"]
    G --> B
    F -->|Yes| H["DEAD"]
    H -->|Operator replays| B
```

1. A scheduled loop processes up to 50 jobs sequentially per pass. It waits 500 ms after a pass. The standard stack starts one loop.
2. [Outbox.claim](../backend/src/main/java/com/ledgerflow/outbox/Outbox.java) runs at `READ_COMMITTED`. It selects one due event ordered by `due, id` using `FOR UPDATE SKIP LOCKED`. Another claimant can take a different row. The transaction stores a random token, increments attempts and sets the due time 30 seconds ahead.
3. Publication checks the token and expiry. The worker marks the event done and inserts the activity row in one transaction. An expired owner updates zero rows. The activity primary key is the event ID.
4. A caught processing failure with a valid lease schedules another attempt after 2, 4, 8, 16, 32, 64 or 128 seconds. The retry handler marks the event dead at attempt eight or later. A crash bypasses that handler. Expiry makes the job claimable again, even when its attempt count is high.
5. Replaying a dead event resets its attempts and schedules it immediately. It cannot move money. The feed orders records by event ID. Concurrent workers could publish out of order.

**Guarantee boundary.** Both the activity row and acknowledgement live in the same MySQL database. If the destination became an external broker, a crash after sending and before acknowledging could deliver a duplicate. A downstream consumer would need to deduplicate by event ID.

[Run the proof cases](verification.md) · [Inspect the API](api.md) · [Reconcile a day](reconciliation.md)
