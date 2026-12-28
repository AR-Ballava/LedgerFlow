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
