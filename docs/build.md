[LedgerFlow](../README.md) / Build history

# How LedgerFlow came together

The [first commit](https://github.com/AR-Ballava/LedgerFlow/commit/08b1d5b) had a React preview and empty Java packages. The preview showed a balanced journal entry. The interesting question was how to preserve that balance when two requests arrive together or the service stops halfway through a payment.

## 1. Make the ledger correct under contention

[22f7246 · Ledger and MySQL tests](https://github.com/AR-Ballava/LedgerFlow/commit/22f7246)

The first milestone established the rules before exposing HTTP endpoints. One Spring service writes the receipt, reservation and eventual posting. JDBC keeps the SQL and lock order visible. A single MySQL transaction can cover every write for one state change.

A unique key by itself only handles retries of the same operation. Two different keys can compete for the same ₹10. The database also needs to serialize access to the wallet and check available funds. See the [two-request timeline](architecture.md#two-different-concurrency-problems).

**Trade-off.** Storing a running balance speeds up spending decisions. The system now has two representations of the balance, so [the audit](checks.sql) must be able to rebuild one from the other.

## 2. Handle callbacks and recovery

[c4c8a0e · API, signatures and outbox](https://github.com/AR-Ballava/LedgerFlow/commit/c4c8a0e)

A valid signature answers who could have sent the callback. It says nothing about how many times that callback arrived. The service verifies the original bytes, then locks the payment and checks the proposed transition.

The activity feed introduced a second problem. A crash could happen after settlement and before the feed update. The outbox records publication intent with settlement. A background worker retries that intent independently. The [recovery tests](../backend/src/test/java/com/ledgerflow/OutboxTest.java) cover competing claims and stale ownership.

**Trade-off.** The feed can be briefly behind the ledger. The implementation keeps the destination local, so MySQL can commit publication and acknowledgement together. An external destination would require an additional delivery contract.

## 3. Check the books against a second record

[e8f153e · Reconciliation](https://github.com/AR-Ballava/LedgerFlow/commit/e8f153e)

The same wrong amount on both legs still produces a balanced journal. Comparing each posted operation with an independent record can reveal that error. The [comparison](../backend/src/main/java/com/ledgerflow/reconciliation/Settlement.java) tracks previously seen IDs separately from clean matches. This is why a duplicate can remove an earlier match.

**Trade-off.** A full UTC day fits in memory under the stated [input limits](reconciliation.md#algorithm-and-limits). Higher volumes would call for a staging table, indexed joins and a completion marker for the batch.

## 4. Make the behavior visible

[340838c · React console](https://github.com/AR-Ballava/LedgerFlow/commit/340838c)

The [React entry point](../frontend/src/main.jsx) selects a request function. In demo mode, [the browser model](../frontend/src/sandbox.js) holds fictional data. In connected mode the same UI sends requests to the same-origin API. The [dashboard components](../frontend/src/Dashboard.jsx) display balances, outcomes and reports.

**Trade-off.** Anyone can explore a payment without database access. The demo and backend are separate implementations. A passing demo is only evidence of browser behavior. The API has its own integration suite.

## 5. Make the build reproducible

[b0ce246 · Docker and end-to-end checks](https://github.com/AR-Ballava/LedgerFlow/commit/b0ce246)

The [multi-stage image](../Dockerfile) builds React, copies the result into Spring's static resources and packages one JAR. Compose supplies MySQL and Redis and waits for their health checks. The [smoke client](../scripts/smoke.mjs) uses the same API as the console and adds the signed callback a provider would send.

**Trade-off.** One image keeps the release simple. Frontend and backend changes ship together, and each running application instance also starts a worker.

## 6. Plan for a failed release

[57b2256 · EC2 release and rollback simulation](https://github.com/AR-Ballava/LedgerFlow/commit/57b2256)

The [release workflow](../.github/workflows/deploy.yml) runs verification before publishing an image. The [host script](../scripts/rollout.sh) pulls the image by digest and checks readiness. [An isolated simulation](../scripts/test-rollout.sh) covers a healthy start and restoration of the previous container after a failed check.

**Trade-off.** A single host incurs downtime during replacement. Restoring the previous container leaves database migrations in place. Keep schema changes compatible with the prior application until the rollback window closes. A real AWS run still requires [provisioned infrastructure](operations.md).

## Where to start reading code

| If you have… | Read | Question to answer |
| --- | --- | --- |
| Two minutes | [LedgerTest](../backend/src/test/java/com/ledgerflow/LedgerTest.java) | What does the system actually guarantee when twenty callers race? |
| Five minutes | [Ledger](../backend/src/main/java/com/ledgerflow/ledger/Ledger.java) and [V1](../backend/src/main/resources/db/migration/V1__ledger.sql) | Which rules are enforced by Java and which by MySQL? |
| Ten minutes | [Callbacks](../backend/src/main/java/com/ledgerflow/webhooks/Callbacks.java), [Outbox](../backend/src/main/java/com/ledgerflow/outbox/Outbox.java) and [Settlement](../backend/src/main/java/com/ledgerflow/reconciliation/Settlement.java) | What happens after a repeated callback, a lost worker or a missing provider row? |
