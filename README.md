# LedgerFlow

**A double-entry payment ledger and settlement reconciliation engine for INR.**

[Ballava Tandi](https://github.com/AR-Ballava) · Java 21 · Spring Boot · MySQL · Redis · React

[![Verify](https://github.com/AR-Ballava/LedgerFlow/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/AR-Ballava/LedgerFlow/actions/workflows/ci.yml)
[**Try the demo**](https://ledgerflow-eight-beta.vercel.app/) · [Run locally](#run-locally) · [Architecture](docs/architecture.md) · [API](docs/api.md) · [Tests](docs/verification.md)

A wallet has ₹10. Twenty requests each try to reserve ₹1 at the same time. **Which ten get the money?**

The order depends on which transaction acquires the wallet lock first. The result must always be ten reservations, ten rejections and ₹0 available. [The MySQL integration test](backend/src/test/java/com/ledgerflow/LedgerTest.java) starts all twenty callers together, checks the result, then releases the holds and verifies that the wallet has ₹10 again.

The detail I’d start with in a code review is that every caller in this test has a **different** idempotency key. A unique key can stop a retry from charging twice. It takes a separate check under a wallet lock to stop two legitimate payments from spending the same rupee.

[![LedgerFlow dashboard with seven days of fictional settlement volume, pending payments and wallet activity](docs/images/overview.png)](https://ledgerflow-eight-beta.vercel.app/)

**Try it in the browser.** Open a pending payment, choose **Settle payment**, then find its ID in **Journal** and **Events**. The [public demo](https://ledgerflow-eight-beta.vercel.app/) runs in browser memory and resets on reload. [Mobile view](docs/images/mobile.png) · [Persistent Docker version](#run-locally)

## Follow ₹49.95 through the ledger

The [end-to-end check](scripts/smoke.mjs) creates a buyer and a merchant, adds ₹50 to the buyer's wallet and submits the same payment twice with one idempotency key. Both requests return the same payment ID.

| Step | Buyer balance | Reserved | Buyer can spend | Merchant balance |
| --- | ---: | ---: | ---: | ---: |
| Fund the buyer | ₹50.00 | ₹0.00 | ₹50.00 | ₹0.00 |
| Reserve ₹49.95 | ₹50.00 | ₹49.95 | ₹0.05 | ₹0.00 |
| Retry the request | ₹50.00 | ₹49.95 | ₹0.05 | ₹0.00 |
| Receive a signed settlement | ₹0.05 | ₹0.00 | ₹0.05 | ₹49.95 |

The reservation reduces spending power immediately. The merchant receives money only at settlement. If the payment fails instead, the buyer can spend all ₹50 again. [See the journal entries and transaction boundaries](docs/architecture.md#the-books).

## How the system fits together

```mermaid
flowchart LR
    UI["React console"] -->|Bearer token| API["Spring Boot API"]
    CB["Provider simulator"] -->|Signed callback| API
    API -->|Request limits| R[("Redis")]
    API -->|Payments and postings| M[("MySQL 8.4")]
    CSV["Settlement CSV"] -->|Upload| API
    M -->|Due outbox rows| W["Activity worker"]
    W -->|Publish and acknowledge| M
```

The Docker image serves React and runs the API and worker in one Java process. MySQL stores the money, request receipts, events and settlement reports. Redis counts requests. The diagram shows connected mode.

| Design question | Decision | Inspect the implementation |
| --- | --- | --- |
| How does a retry avoid a second debit? | Bind a unique key to the wallet IDs and normalized amount in the payment transaction. | [Ledger.java](backend/src/main/java/com/ledgerflow/ledger/Ledger.java) |
| What keeps the books balanced? | One journal row pairs a debit and a credit with a single positive amount. A SQL view exposes both legs. | [Ledger schema](backend/src/main/resources/db/migration/V1__ledger.sql) |
| Who can finalize a payment? | A signed callback or the authenticated sandbox operator. The first terminal outcome wins. | [Callback verifier](backend/src/main/java/com/ledgerflow/webhooks/Callbacks.java) |
| What if activity publication stops? | Commit the event with the payment. A worker can reclaim an expired lease. | [Outbox.java](backend/src/main/java/com/ledgerflow/outbox/Outbox.java) |
| How are settlement errors found? | Compare a UTC day's posted transfers with provider rows by UUID and decimal amount. | [Settlement.java](backend/src/main/java/com/ledgerflow/reconciliation/Settlement.java) |

## Run locally

Install Git, Docker with Compose v2, and Node.js 22.12 or newer. Docker builds the Java application and frontend.

```sh
git clone https://github.com/AR-Ballava/LedgerFlow.git
cd LedgerFlow
node scripts/init.mjs
docker compose up -d --build --wait
```

1. Open [127.0.0.1:8180](http://127.0.0.1:8180). Select **Connect** and paste the value of `OPERATOR_TOKEN` from your local `.env`. Keep it private. Run the initializer only once.
2. Create two wallets under **Wallets**. Add ₹50 to the first. Use **New payment** to reserve ₹49.95 for the second.
3. In **Payments**, review the pending payment. Settle it and compare your balances with the table above.
4. In **Reconciliation**, export the UTC posting day's CSV. Change `49.95` to `49.94` and upload it. The report should flag a one-paisa mismatch without moving funds.

For a repeatable check, run `node --env-file=.env scripts/smoke.mjs`. It creates sample records in the local database. Stop with `docker compose down`. The named volume retains the data.

[Setup, configuration and troubleshooting](docs/running.md) · [Run the full test suite](docs/verification.md#run-the-tests)

## Explore the project

| Guide | What you can trace |
| --- | --- |
| [Architecture and data model](docs/architecture.md) | Payment sequence, SQL locks, ledger rules, outbox recovery and design trade-offs |
| [API reference](docs/api.md) | Every endpoint, payloads, signatures, retries, errors and limits |
| [Settlement walkthrough](docs/reconciliation.md) | A worked CSV with all four discrepancy types |
| [Verification](docs/verification.md) | Race conditions, failure simulations, SQL audits and CI evidence |
| [Build history](docs/build.md) | Six milestones from the first ledger transaction to the release workflow |
| [Operations](docs/operations.md) | Container lifecycle, AWS prerequisites, deployment and rollback |

## Scope

LedgerFlow is a **single-operator sandbox** with fictional funds. The public demo and local API are separate. The default stack runs one scheduled worker. The tests exercise competing claims, stale leases and recovery. The activity feed stays in MySQL.

[GitHub Actions](.github/workflows/ci.yml) builds and tests the stack and simulates a failed rollout. The [manual AWS workflow](.github/workflows/deploy.yml) targets an existing EC2 host with RDS and Redis. A live AWS rollout remains unverified. Real payments would also require individual operator identities, authorization, audited reversals and independent security review.
