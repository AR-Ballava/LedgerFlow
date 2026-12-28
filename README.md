# LedgerFlow

A payment ledger and reconciliation sandbox in development.

## Frontend

The React homepage displays a static preview. No backend is connected.

With Node.js 22.12 or newer, run the following commands.

```sh
cd frontend
npm ci
npm run dev
```

Run `npm run build` for production. For Vercel, use `frontend` as the root directory and the Vite preset.

## Backend

The backend contains only placeholder directories for Java 21 and Spring Boot. The proposed packages cover accounts, payments, ledger entries, webhooks, outbox processing and settlement reconciliation. There is no runnable API yet.
