[LedgerFlow](../README.md) / Performance

# Reserve and settle a payment

**128.04 completed payments/s · 59.13 ms p95** in [GitHub Actions run 52598362054](https://github.com/AR-Ballava/LedgerFlow/actions/runs/52598362054). This is a short, single-host test with six concurrent clients competing for the same pair of wallets. It measures the time to reserve funds and apply a signed settlement.

[Benchmark source at the measured commit](https://github.com/AR-Ballava/LedgerFlow/blob/dccf2cdbf2a14a5b2b10ad90e85e610195b3c52c/scripts/benchmark.mjs) · [CI job and logs](https://github.com/AR-Ballava/LedgerFlow/actions/runs/52598362054/job/162757503446) · [Raw CI artifact](https://github.com/AR-Ballava/LedgerFlow/actions/runs/52598362054/artifacts/18177232373)

## Results from the reference run

| Sample | Payments | Elapsed ms | Payments/s | p50 ms | p95 ms | p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Round 1 | 60 | 529.94 | 113.22 | 51.89 | 65.50 | 70.60 |
| Round 2 | 60 | 435.68 | 137.71 | 42.26 | 49.85 | 55.41 |
| Round 3 | 60 | 440.17 | 136.31 | 44.39 | 52.83 | 57.84 |
| Combined | 180 | 1405.79 | 128.04 | 45.84 | 59.13 | 67.86 |

The Linux x64 runner reported an Intel Xeon 6975P-C, Node.js v22.24.0 and 4 available parallel workers. The application ran in the repository's [Compose stack](../compose.yaml) with Java 21, MySQL 8.4.8 and Redis 7.4. The Node client and Docker stack shared one host. The normal Redis rate limits and outbox scheduler were active.

An independent Windows x64 Docker Desktop run on an AMD Ryzen 3 7320U with Node.js v22.19.0 completed the same measured workload in 6,603.04 ms, or **27.26 payments/s** with **443.41 ms p95**. Differences in host resources, startup state, networking and storage prevent attributing the gap to any one factor. Use the same environment for regression comparisons.

## What the clock measures

1. Create two unique wallets and fund the payer with ₹2.00. Run 12 warm-up payments. Discard warm-up timings.
2. Run three rounds of 60 transfers. Six clients issue work in a closed loop. Each starts the next payment after the previous callback completes.
3. Start a timer before creating a request key. POST a ₹0.01 reservation to `/api/payments`. Read the receipt, sign the callback and POST it to `/api/webhooks`. Stop after reading its response.
4. Check account balances and zero reserved funds after each round. Outside timing, read the journal to verify **192 unique receipt IDs and 192 correct postings**, including warm-ups. The payer ends with ₹0.08 and the recipient holds ₹1.92.
5. Divide 180 by the sum of the three measured round durations in seconds. Sort the 180 individual end-to-end latencies and use nearest rank for the percentiles. The combined p95 is the 171st sorted observation.

The measured portion contains 360 HTTP requests. Any unexpected HTTP response, duplicate ID, timeout or balance failure fails the job. There are no automatic retries. Setup, warm-up, between-round verification, final audits and asynchronous activity completion are outside the timed workload.

**Interpretation.** The run lasts about 1.4 measured seconds. It does not establish sustained throughput, capacity at higher concurrency, a production SLA, or an external payment provider's response time. The shared cash account, wallet lock contention, database durability settings, request windows and real network latency can all change performance. This benchmark has no Kafka dependency.

## Reproduce it

Use a fresh local development stack with an otherwise idle ledger. The script adds two wallets, a funding entry and 192 settled payments. It expects its postings to remain in the newest 300 journal rows and all requests to fit the active rate windows.

```sh
node scripts/start.mjs
node --env-file=.env scripts/benchmark.mjs
```

To save raw samples, supply an unused filename as the last argument, for example `node --env-file=.env scripts/benchmark.mjs benchmark-local.json`. The script refuses to overwrite an existing file. Wait at least 60 seconds between runs so the operator and callback buckets reset. A 429 invalidates the run. Do not disable the guard to improve a score.

[Verify](../.github/workflows/ci.yml) repeats this workload on each push, publishes the round table in the job summary and uploads `payment-benchmark/benchmark.json` for 30 days. Downloads may require GitHub sign-in. Each sample contains `round`, `reserveMs`, `callbackMs` and `totalMs`. Round zero is the warm-up. Use the job and commit IDs to identify the baseline after the artifact expires.

<details>
<summary>Reference job output and artifact identity</summary>

```text
2026-12-29T19:40:12.5950285Z ## LedgerFlow payment benchmark
2026-12-29T19:40:12.5970545Z Six concurrent clients on one wallet pair. Each payment includes a reservation and a signed settlement.
2026-12-29T19:40:12.5971567Z 12 warm-ups excluded. All 192 unique postings and wallet balances verified. No request retries.
2026-12-29T19:40:12.5972521Z | Sample | Payments | Elapsed ms | Payments/s | p50 ms | p95 ms | p99 ms |
2026-12-29T19:40:12.5973123Z | --- | ---: | ---: | ---: | ---: | ---: | ---: |
2026-12-29T19:40:12.5973752Z | Round 1 | 60 | 529.94 | 113.22 | 51.89 | 65.50 | 70.60 |
2026-12-29T19:40:12.5974264Z | Round 2 | 60 | 435.68 | 137.71 | 42.26 | 49.85 | 55.41 |
2026-12-29T19:40:12.5974735Z | Round 3 | 60 | 440.17 | 136.31 | 44.39 | 52.83 | 57.84 |
2026-12-29T19:40:12.5975238Z | Combined | 180 | 1405.79 | 128.04 | 45.84 | 59.13 | 67.86 |
2026-12-29T19:40:12.5976277Z {"commit":"dccf2cdbf2a14a5b2b10ad90e85e610195b3c52c","node":"v22.24.0","platform":"linux","arch":"x64","cpu":"Intel(R) Xeon(R) 6975P-C","parallelism":4}
```

GitHub recorded SHA-256 digest `a88e63a62ae5d87179ee9a5c47fcf511d0900611edfbe149c2427dfc3b7443c1` for the ZIP archive of artifact 18177232373.

</details>
