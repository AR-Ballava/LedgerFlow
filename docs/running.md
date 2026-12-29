[LedgerFlow](../README.md) / Local setup

# Run LedgerFlow

| Goal | Use | Where data lives |
| --- | --- | --- |
| Explore the interface | [Public demo](https://ledgerflow-eight-beta.vercel.app/) | Current browser tab, reset on reload |
| Exercise the actual ledger | Docker Compose and **Connect** | MySQL named volume |
| Change React components | Vite development server | Demo or proxied local API |
| Change Java or SQL | Rebuild the app or [run the integration tests](verification.md#run-the-tests) | Local volume or disposable test database |

## First launch

Install Git, Docker Engine with Compose v2 or Docker Desktop in Linux container mode, and Node.js 22.12+. Use a shell with access to Docker. On Windows the commands below work in PowerShell. If the PowerShell execution policy blocks `npm.ps1`, use `npm.cmd` for npm commands.

```sh
git --version
docker version
docker compose version
node --version
git clone https://github.com/AR-Ballava/LedgerFlow.git
cd LedgerFlow
node scripts/start.mjs
docker compose ps
```

From an existing checkout, run **`node scripts/start.mjs`** in the repository root. The [launcher](../scripts/start.mjs) runs [credential generation](../scripts/init.mjs) only if `.env` is absent, then executes `docker compose up -d --build --wait`. It preserves an existing configuration. The first build downloads images, Java dependencies and npm packages. Docker runs the frontend build with Node 22, packages its assets into the Spring Boot JAR with Maven and starts a Java 21 runtime as UID 10001. [Dockerfile](../Dockerfile) · [Compose](../compose.yaml)

Wait for `mysql`, `redis` and `app` to become healthy. The first two services run on the internal Docker network. Open [readiness](http://127.0.0.1:8180/actuator/health/readiness) to check the API and its dependencies. Expect `"status":"UP"`.

### Connect to persistent storage

1. Open [the console](http://127.0.0.1:8180). It starts in **Demo mode** even on Docker.
2. Open the local `.env` in an editor. Copy only the value after `OPERATOR_TOKEN=`. Paste it into **Connect** on your own local instance. Keep this file out of screen recordings, commits and support messages.
3. Confirm the header says **API connected**. A fresh database has a cash account and no user wallets. Sample wallets belong to the browser demo.
4. Create wallets called Buyer and Merchant. Add ₹50 to Buyer. Create a ₹49.95 payment from Buyer to Merchant. Check that Buyer has ₹0.05 available and ₹49.95 reserved.
5. Open **Payments**, select the pending transaction and settle it. Verify the two wallets and the journal. Copy the payment ID and find the corresponding event. Use refresh if publication is still pending.
6. Try the [CSV walkthrough](reconciliation.md). Use the **UTC posting date**. The interface displays transaction times in the browser's local time zone.

Reloading the page clears the in-memory operator token. Connect again to see your saved records. Disconnecting does not revoke the server token. The public demo needs no credentials.

## Daily commands

Run these from the repository root.

| Task | Command |
| --- | --- |
| Start existing services | `docker compose up -d --wait` |
| Inspect service health | `docker compose ps` |
| Read the latest API logs | `docker compose logs --tail=100 app` |
| Rebuild after code changes | `docker compose up -d --build --wait` |
| Check the packaged app with sample records | `node --env-file=.env scripts/smoke.mjs` |
| Exercise every API route with fictional records | `node --env-file=.env scripts/examples.mjs` |
| Stop containers and keep the database | `docker compose down` |

The smoke script creates two wallets, one funding entry, one settled transfer and a report on every run. It reads the whole day's transfer export. Use an isolated development stack when other people may be posting payments. Removing the MySQL volume destroys the local ledger.

## Configuration

[The initializer](../scripts/init.mjs) creates three independent random values in `.env`. The app reads [Spring configuration](../backend/src/main/resources/application.yml). Docker Compose supplies the database hostnames and port mappings.

| Variable | Used by | Local behavior |
| --- | --- | --- |
| `DB_PASSWORD` | MySQL and Spring | Required. MySQL initializes the user with this on the first volume creation. |
| `OPERATOR_TOKEN` | API and smoke check | Required for operator endpoints. One shared operator controls all wallets. |
| `WEBHOOK_SECRET` | Callback verifier and smoke check | Required. Keep it server-side. Use a different value from the operator token. |
| `APP_PORT` | Compose and smoke check | Optional host port, default `8180`. The app listens on `8080` inside the container. |
| `DB_URL`, `DB_USER` | Spring | Compose sets the URL to the internal `mysql` service and the user to `ledgerflow`. |
| `REDIS_URL` | Spring | Compose points to `redis://redis:6379`. |

The application requires two distinct secrets of at least 32 characters. Keep the generated values. Changing only the password in `.env` cannot change an existing MySQL user's password. Keep a secure copy of the configuration with the development volume. Use the [AWS configuration](operations.md) for a remote deployment.

## Work on the frontend

Keep Docker running on the default port for connected mode. In a second terminal run the following from the repository root.

```sh
cd frontend
npm ci
npm run dev
```

Open the URL Vite prints. [Vite](../frontend/vite.config.js) forwards `/api` to `http://127.0.0.1:8180`. Update that target if you changed the Docker host port. For demo-only work, the frontend runs independently. The browser stores demo amounts as integer paise during arithmetic. The connected API uses decimal strings.

## Troubleshooting

| Symptom | Check first |
| --- | --- |
| Docker cannot connect to the daemon | Start Docker Desktop or the Linux daemon. Check that `docker version` shows a server. |
| Initializer reports `EEXIST` | The file is protected against overwrites. Keep the existing credentials. |
| Port 8180 is already bound | Add a free `APP_PORT` to `.env`, start Compose again and use that port in the URL. |
| Nothing persists after reload | Reconnect and check the header. The initial browser view always shows sample data. |
| API returns 401 | Use the local operator token for operator routes. Check the timestamp and raw signed body on callback requests. |
| API returns 409 on a retry | Compare the wallet IDs and amount with the original key. Check for a terminal payment or insufficient funds. |
| Health stays down | Inspect Compose status and app logs. Verify the stored database password, Redis connection and Flyway startup before changing data. |
| An event is missing | Refresh **Events**. Inspect the backlog and the [recovery rules](architecture.md#activity-and-crash-recovery). |
| The CSV is empty | Select the UTC day of settlement. Funding, failed payments and holds are excluded. |

[API examples](api.md) · [Tests and audits](verification.md) · [Deployment](operations.md)
