import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import { availableParallelism, cpus } from 'node:os'
import { performance } from 'node:perf_hooks'
import { createPair, request } from './client.mjs'

const concurrency = 6
const warmup = 12
const perRound = 60
const rounds = 3
const pair = await createPair('2.00')
const ids = new Set()
const samples = []
const money = n => (n / 100).toFixed(2)

async function runRound(round, count) {
  let next = 0
  const start = performance.now()
  async function worker() {
    while (next++ < count) {
      const before = performance.now()
      const { id } = await request('/api/payments', {
        key: randomUUID(), body: { ...pair, amount: '0.01' }
      })
      const reserved = performance.now()
      assert.ok(id && !ids.has(id), 'A fresh operation must have a unique receipt')
      ids.add(id)
      await request('/api/webhooks', { body: { id, outcome: 'SETTLED' } })
      const end = performance.now()
      samples.push({ round, reserveMs: reserved - before, callbackMs: end - reserved, totalMs: end - before })
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  const elapsed = performance.now() - start
  const { accounts } = await request('/api/overview')
  const buyer = accounts.find(a => a.id === pair.payer)
  const merchant = accounts.find(a => a.id === pair.payee)
  const completed = warmup + round * perRound
  assert.equal(ids.size, completed)
  assert.equal(buyer.available, money(200 - completed))
  assert.equal(buyer.reserved, '0.00')
  assert.equal(merchant.balance, money(completed))
  return elapsed
}

await runRound(0, warmup)
const durations = []
for (let round = 1; round <= rounds; round++) {
  durations.push(await runRound(round, perRound))
}

// Audit the journal independently of wallet balances. Exclude setup and audits from timing.
const journal = new Map()
for (let page = 0; page < 3; page++) {
  const data = await request('/api/overview?page=' + page)
  for (const j of data.journal.filter(j => ids.has(j.id))) {
    assert.equal(j.amount, '0.01')
    assert.equal(j.debit, pair.payer)
    assert.equal(j.credit, pair.payee)
    assert.ok(!journal.has(j.id))
    journal.set(j.id, j.seq)
  }
}
assert.equal(journal.size, ids.size)
const measured = samples.filter(s => s.round > 0)
assert.equal(measured.length, rounds * perRound)
function summary(rows, ms) {
  const sorted = rows.map(r => r.totalMs).sort((a,b) => a-b)
  const percentile = p => sorted[Math.ceil(p * sorted.length) - 1].toFixed(2)
  return [rows.length, ms.toFixed(2), (rows.length * 1000 / ms).toFixed(2),
    percentile(0.50), percentile(0.95), percentile(0.99)]
}
const table = durations.map((duration,i) => [
  'Round ' + (i+1), ...summary(measured.filter(r => r.round === i+1), duration)
])
table.push(['Combined', ...summary(measured, durations.reduce((sum,d) => sum+d, 0))])
const environment = { commit: process.env.GITHUB_SHA, node: process.version,
  platform: process.platform, arch: process.arch, cpu: cpus()[0].model, parallelism: availableParallelism() }
const report = [
  '## LedgerFlow payment benchmark', '',
  'Six concurrent clients on one wallet pair. Each payment includes a reservation and a signed settlement.',
  '12 warm-ups excluded. All 192 unique postings and wallet balances verified. No request retries.',
  '', '| Sample | Payments | Elapsed ms | Payments/s | p50 ms | p95 ms | p99 ms |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...table.map(row => '| ' + row.join(' | ') + ' |'), '',
  JSON.stringify(environment), ''
].join('\n')
console.log(report)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
if (process.argv[2]) writeFileSync(process.argv[2],
  JSON.stringify({ environment, concurrency, warmup, perRound, rounds, durations, table, samples }, null, 2)+'\n',
  { flag: 'wx' })
