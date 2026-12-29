[LedgerFlow](../README.md) / Operations

# Operating LedgerFlow

The full stack is a single-operator sandbox. Use fictional data. The operator can mint sandbox funds and finalize pending payments. Authentication is a shared bearer token. There is no per-user identity, KYC, external funds movement or banking compliance boundary. The in-memory demo does not talk to the ledger. The Docker image serves the React assets and API from one origin. Redis limits traffic, while MySQL holds the source of truth. The deployment has a brief interruption on each release.

## Monitoring and incident response

From the repository root, start with these read-only checks. They do not create wallets or payments.

```sh
docker compose ps
node --env-file=.env scripts/status.mjs
docker compose logs --tail=100 app
docker stats --no-stream
```

The [status script](../scripts/status.mjs) calls both health probes and the authenticated events API. A healthy idle stack reports `UP` twice and zero unfinished events. A request failure, a non-UP probe or any observed dead event produces a nonzero exit code. The events API caps its backlog at 100 rows. For an uncapped count and the oldest creation time per status, [run the SQL audit](verification.md#audit-stored-balances).

| Signal | First investigation | Recovery check |
| --- | --- | --- |
| Liveness fails | Check whether the Java container is running, startup errors, memory pressure and the host port. | Liveness returns 200 and `UP`. |
| Liveness passes, readiness fails | Check MySQL and Redis health separately. Inspect connection failures, migration status and TLS configuration. | Readiness returns 200. Confirm authenticated reads work before allowing traffic. |
| HTTP 429 increases | Compare traffic against the [request windows](api.md#request-rules). Look for a single reverse proxy sharing a bucket. | Respect the retry interval. Verify unique keys stay associated with the original requests. |
| HTTP 409 increases | Separate expected insufficient funds from duplicate names, changed retry payloads or conflicting outcomes. | Trace one receipt and its payment before initiating a new operation. |
| Activity lags | Compare the oldest incomplete event across two snapshots. Check scheduler logs and whether leases are being reclaimed. | The oldest event advances and the queue shrinks. Investigate repeated failures before replaying. |
| A payment stays pending | Compare the original receipt with the callback sender's record. Check clock skew, content bytes and signature errors. | A verified terminal outcome releases the hold. Expiring an outbox lease cannot finalize a payment. |
| A balance or reservation audit returns a row | Pause new writes, retain a consistent snapshot and compare the affected operation IDs with independent evidence. | Re-run both audits and reconcile the posting day after an approved correction. |

For a deployed environment, collect request counts, status codes and latency at the reverse proxy, host resource use, database lock waits, Redis availability and oldest unfinished event age. Establish alert thresholds from the environment's own baseline. Page an operator on a financial discrepancy and investigate any dead event. Avoid logging bearer tokens, signing secrets or raw settlement files.

**What ships today.** Actuator health endpoints, Docker health checks, service logs, the status command and the SQL audit are available. A hosted metrics dashboard, on-call notifications and recurring backup restore drills still require operational setup.

### Investigate a dead event

1. Record its numeric event ID, operation UUID, type and attempts from **Events**. Use the numeric ID when searching worker error logs.
2. Resolve the underlying failure and check the payment and journal first. A missing activity row does not imply a failed payment.
3. Select **Replay** on the dead event once. Observe the backlog and published feed. A 409 means the event is no longer eligible. Do not create a replacement payment to repair activity.
4. If it returns to the dead state, retain the error context and investigate further before retrying.

## AWS deployment contract

```mermaid
flowchart TD
    A["Manual dispatch on main"] --> B["Verify application and rollback simulation"]
    B --> C["Production environment and AWS OIDC"]
    C --> D["Push image to ECR"]
    D --> E["Send digest through Systems Manager"]
    E --> F["EC2 pulls image and reads SecureString"]
    F --> G["Start replacement container"]
    G --> H{"API, RDS and Redis ready?"}
    H -->|Yes| I["Remove old container"]
    H -->|No| J["Restore previous container if available"]
```

The [workflow](../.github/workflows/deploy.yml) and [host script](../scripts/rollout.sh) describe the planned AWS path. CI exercises the [simulation](../scripts/test-rollout.sh) with stubbed commands. A live cloud release remains unverified. For local use start with [Docker Compose](running.md).

The manual **Deploy to EC2** workflow targets existing infrastructure. It does not provision resources. Budget and provision the following before running it.

- A private MySQL 8.4 RDS database named `ledgerflow`, backups with point-in-time recovery, encryption, a security group allowing MySQL only from the application tier and a tested restore procedure. The migration identity needs schema, view, index and trigger privileges. If binary logging is enabled, configure `log_bin_trust_function_creators=1` in the dedicated parameter group for trigger creation, restricting DDL to trusted migration users. Keep binary logs enabled for recovery. Review the setting with your database administrator.
- A private TLS-enabled Redis endpoint. Restrict access to the application tier.
- An x86-64 Linux EC2 instance with Docker Engine, AWS CLI v2, Systems Manager Agent, Bash, flock, curl, at least 2 GiB RAM and outbound access to ECR, S3 and Systems Manager. Require IMDSv2. The host's TLS reverse proxy forwards to loopback port 8180. Permit HTTPS ingress only. Configure a 1 MiB body limit and edge request throttling. Strip untrusted forwarded headers. The application counts the direct peer address, which can be a shared proxy. Monitor the shared limits of 300 operator requests, 300 callbacks and 30 unauthenticated requests per minute per address.
- An immutable-tag ECR repository named `ledgerflow`, image scanning, and lifecycle rules that retain rollback candidates.
- A GitHub **production** environment restricted to main, with deployment review enabled. Define variables `AWS_REGION`, `AWS_DEPLOY_ROLE` and `EC2_INSTANCE_ID`. Trust GitHub's OIDC provider for audience `sts.amazonaws.com` and subject `repo:AR-Ballava/LedgerFlow:environment:production`. Grant only ECR authentication and push/describe on the project repository, SSM SendCommand on the deployment instance and AWS-RunShellScript document, and ListCommandInvocations. Treat this role as privileged host access.
- The instance role requires Systems Manager managed-instance access, ECR pull, GetParameter for `/ledgerflow/production/env` and decryption for the corresponding key. Keep application secrets outside GitHub.

### Configuration

Install a PKCS12 trust store containing the applicable [RDS root CA certificates](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html) at `/etc/ledgerflow/rds.p12` on EC2, readable by container UID 10001. Use the trust-store password specified in the JDBC URL. It contains public certificates only. Track CA expiry and test rotation.

Create the SecureString parameter `/ledgerflow/production/env` with newline-delimited Docker environment entries, without shell quotes. Replace all example hosts and placeholders. Generate independent random tokens of at least 32 bytes. URL-encode credentials embedded in URLs.

```dotenv
DB_URL=jdbc:mysql://<rds-host>:3306/ledgerflow?connectionTimeZone=UTC&sslMode=VERIFY_IDENTITY&trustCertificateKeyStoreUrl=file:/app/rds.p12&trustCertificateKeyStoreType=PKCS12&trustCertificateKeyStorePassword=changeit
DB_USER=<runtime-user>
DB_PASSWORD=<runtime-password>
SPRING_FLYWAY_USER=<migration-user>
SPRING_FLYWAY_PASSWORD=<migration-password>
SPRING_FLYWAY_URL=jdbc:mysql://<rds-host>:3306/ledgerflow?connectionTimeZone=UTC&sslMode=VERIFY_IDENTITY&trustCertificateKeyStoreUrl=file:/app/rds.p12&trustCertificateKeyStoreType=PKCS12&trustCertificateKeyStorePassword=changeit
REDIS_URL=rediss://default:<password>@<redis-host>:6379
OPERATOR_TOKEN=<random-operator-token>
WEBHOOK_SECRET=<independent-random-webhook-secret>
```

Grant the runtime user SELECT on the application tables, INSERT on accounts, requests, payments, journal, outbox, activity and settlement_reports, and UPDATE on accounts, requests, payments and outbox. No journal updates, deletes or schema changes are needed. Restrict access to Docker and the instance because runtime environment variables are visible to host administrators. Rotate tokens via parameter replacement and redeployment.

### Release and recovery

1. Verify a recent restorable backup and compatibility with the prior version. Review every migration. MySQL DDL can commit outside a transaction. Prefer additive migrations and delay destructive changes.
2. Dispatch **Deploy to EC2** from main. Tests and the Docker smoke check gate the release. The workflow pushes a versioned image to ECR and sends its digest via [Systems Manager Run Command](https://docs.aws.amazon.com/systems-manager/latest/userguide/run-command.html). The host pulls the image before stopping the old container.
3. The host polls `/actuator/health/readiness` for application, MySQL and Redis health. The rollout script attempts to restore the previous container if startup fails. Schema and data changes are not rolled back by replacing the image. On timeout check command history, container status and Flyway history before retrying. Never blindly repair a failed migration.
4. Verify the UI over HTTPS, access rejection for anonymous API requests and the latest settled payment. For manual rollback invoke `scripts/rollout.sh <previous-image-by-digest> <region>` on the host after verifying schema compatibility.
5. Send service logs and host metrics to your monitoring system. Alert on readiness failures, elevated 5xx/429 responses, dead events, growing event age, expired leases, disk space, backup failures and nonzero differences in [the SQL checks](checks.sql). Set retention for reports, logs, backups and operator records. Investigate pending payments with the provider before simulating a terminal response. Replaying an outbox event only rebuilds activity.

To investigate a discrepancy, retain the original provider file separately, confirm its UTC date and currency, compare the report to journal references and obtain an independent provider record. Never manually edit journal rows. A real-money product would require an audited correction workflow, stronger operator identity and independent operational and security review.
