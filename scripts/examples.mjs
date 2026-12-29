import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createPair, request } from './client.mjs'

for (const probe of ['', '/liveness', '/readiness']) {
  const result = await request('/actuator/health' + probe)
  assert.equal(result.status, 'UP')
}
const pair = await createPair('50.00')
console.log('Created and funded', pair)
const payment = { key: randomUUID(), body: { ...pair, amount: '49.95' } }
const { id } = await request('/api/payments', payment)
assert.equal((await request('/api/payments', payment)).id, id)
await request('/api/payments', {
  key: payment.key, body: { ...pair, amount: '49.94' }, expected: 409
})
await request('/api/payments', {
  key: randomUUID(), body: { ...pair, amount: '0.06' }, expected: 409
})
console.log('Reserved once, rejected a conflicting key and overspending', id)
await request('/api/webhooks', { body: { id, outcome: 'SETTLED' } })
await request('/api/webhooks', { body: { id, outcome: 'SETTLED' } })
const failed = await request('/api/payments', {
  key: randomUUID(), body: { ...pair, amount: '0.05' }
})
await request('/api/payments/' + failed.id + '/simulate', { body: { outcome: 'FAILED' } })
const data = await request('/api/overview?page=0')
assert.equal(data.accounts.find(a => a.id === pair.payer).available, '0.05')
assert.equal(data.accounts.find(a => a.id === pair.payee).balance, '49.95')
const [posting] = data.journal.filter(j => j.id === id)
assert.equal(posting.amount, '49.95')
console.log('Signed settlement, repeat callback and simulated failure passed')

const query = '?day=' + new Date(posting.posted * 1000).toISOString().slice(0,10)
const csv = await request('/api/reconciliation/export' + query)
assert.ok(csv.includes(id + ',49.95'))
const changed = csv.replace(id + ',49.95', id + ',49.94')
const report = await request('/api/reconciliation' + query, { body: changed })
assert.ok(report.issues.some(i => i.id === id && i.type === 'MISMATCH'))
const history = await request('/api/reconciliation')
assert.ok(history.some(r => r.id === report.id))
assert.equal((await request('/api/reconciliation/' + report.id)).id, report.id)
console.log('Stored and retrieved the one-paisa discrepancy', report.id)

let event
for (let i = 0; i < 30 && !event; i++) {
  const { recent } = await request('/api/events')
  event = recent.find(e => e.reference === id && e.type === 'SETTLED')
  if (!event) await wait(500)
}
assert.ok(event, 'Missing published settlement')
// Only DEAD jobs can be replayed. This published event must stay untouched.
await request('/api/events/' + event.id + '/replay', { body: {}, expected: 409 })
console.log('Published event rejected replay as expected')
