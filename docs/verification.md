[LedgerFlow](../README.md) / Verification

# Proving the ledger rules

The fastest review starts with [LedgerTest](../backend/src/test/java/com/ledgerflow/LedgerTest.java). A barrier releases twenty callers together. The assertions focus on observable results such as accepted reservations, final balances and journal rows. The tests make no throughput or latency claim.

## Run the tests

Use Docker with Compose v2, JDK 21, Maven 3.9 and Node.js 22.12+. Run each block from the repository root. The integration tests use a separate Compose project and a real MySQL 8.4 database.

```sh
docker compose -f compose.test.yaml up -d --wait
mvn -B -ntp -f backend/pom.xml verify
docker compose -f compose.test.yaml down
```

Run the last command even if Maven fails. The test database lives on a memory-backed filesystem. It uses loopback port 33316 for MySQL and 36379 for Redis. Check [the test profile](../backend/src/test/resources/application-test.yml) if these ports are occupied. Never point the suite at a database you want to keep.

```sh
cd frontend
npm ci
node --test
npm run build
```

### What each test protects

| Suite | Cases | What to look for |
| --- | ---: | --- |
| [LedgerTest](../backend/src/test/java/com/ledgerflow/LedgerTest.java) | 4 | Twenty retries of a top-up produce one receipt. Twenty ₹1 holds against ₹10 accept ten. Repeated settlement creates two legs. A rollback leaves its key reusable. |
| [ApiTest](../backend/src/test/java/com/ledgerflow/ApiTest.java) | 2 | Anonymous access fails. Stale and altered callbacks fail. Identical outcomes succeed and a conflicting outcome returns 409. A CSV export round-trips through a stored report. |
| [OutboxTest](../backend/src/test/java/com/ledgerflow/OutboxTest.java) | 2 | A claimant skips a locked row. A stale owner cannot publish after reclaim. Processing failures schedule retries and eventually require replay. |
| [SettlementTest](../backend/src/test/java/com/ledgerflow/SettlementTest.java) | 2 | All four discrepancy types, numeric equivalence, quoted fields, invalid precision and malformed rows |
| [Browser data model](../frontend/test/sandbox.test.js) | 2 | Reservation and settlement in integer paise, export and comparison, overspending and precision rejection |

The first three suites exercise Spring and MySQL. The CSV unit tests run the comparison directly. The Node tests exercise the local demo model. For the original implementation baseline, see [the verification run for commit 57b2256](https://github.com/AR-Ballava/LedgerFlow/actions/runs/52348085187).

### What the recovery tests establish

The integration profile disables the scheduled worker so tests can control claims. One test holds a row lock in a transaction and claims work from a second thread. It then sets an existing lease's due time in the past and verifies that only the new owner can publish. Another test drives the retry handler and checks the dead state and replay.

These tests simulate contention and expiry. They leave two useful follow-ups for a deployment exercise. Run several application instances against the same database, then terminate one between claim and publication and measure recovery time. The packaged smoke check exercises the default single scheduler.

## Verify the packaged application

After [starting the local stack](running.md), run this from the repository root against a development database.

```sh
node --env-file=.env scripts/smoke.mjs
```

Expected success message from [the script](../scripts/smoke.mjs) is `PASS · UI, authentication, funding, retries, webhook, journal, CSV and worker`. It checks the HTML response, exercises the API directly, creates sample records and polls the event feed for the settlement. It does not automate browser clicks. For a manual browser check, follow the [wallet walkthrough](running.md#connect-to-persistent-storage).

## Audit stored balances

[checks.sql](checks.sql) uses a read-only, consistent snapshot. Run this against the local Compose stack. The MySQL client runs inside the database container, so no host installation is needed.

**PowerShell**

```powershell
Get-Content -Raw docs/checks.sql | docker compose exec -T mysql sh -c 'MYSQL_PWD=$MYSQL_PASSWORD mysql -uledgerflow ledgerflow'
```

**Bash**

```bash
docker compose exec -T mysql sh -c 'MYSQL_PWD=$MYSQL_PASSWORD mysql -uledgerflow ledgerflow' < docs/checks.sql
```

| Query | Expected result | Investigate if rows appear |
| --- | --- | --- |
| Recompute each account from the journal | No rows | Stored balance differs from posted history |
| Sum pending holds per payer | No rows | Reserved amount differs from pending payments |
| Group unfinished events | Empty once caught up | Check the oldest pending event, lease time and dead events |

An idle, healthy stack can produce no output. Check the command's exit status. A growing queue deserves investigation even if the books balance. Do not repair mismatches by editing journal rows.

## Continuous integration

The [API examples](../scripts/examples.mjs) exercise all 15 operations against the packaged application. The [status check](../scripts/status.mjs) inspects readiness and unfinished events. The [performance test](benchmark.md) measures a successful reservation and signed settlement as one payment. Each run archives raw samples and publishes the latency distribution in the Actions summary.

[Verify](../.github/workflows/ci.yml) runs on a push, a pull request or a call from the release workflow. It starts the disposable services, runs Maven verification and the frontend tests, builds a fresh Docker stack, runs the smoke script and exercises the [rollout simulation](../scripts/test-rollout.sh). That simulation runs without network access and substitutes local commands for AWS, Docker and the readiness probe.

[Latest CI runs](https://github.com/AR-Ballava/LedgerFlow/actions/workflows/ci.yml) · [Operations](operations.md)
