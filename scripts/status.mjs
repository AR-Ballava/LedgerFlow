import { request } from './client.mjs'

// A read-only snapshot. Use docs/checks.sql to audit all unfinished events.
async function snapshot() {
  for (const probe of ['liveness','readiness']) {
    const result = await request('/actuator/health/' + probe)
    console.log(probe, result.status)
    if (result.status !== 'UP') process.exitCode = 1
  }
  const { backlog, recent } = await request('/api/events')
  const counts = { READY: 0, LEASED: 0, DEAD: 0 }
  for (const event of backlog) counts[event.status]++
  console.log('Outbox (up to 100 events)', counts)
  if (backlog.length === 100) console.warn('Backlog may be truncated. Run the SQL checks.')
  if (counts.DEAD) process.exitCode = 1
  console.log('Newest published event by ID', recent[0]?.id ?? 'none')
}

try {
  await snapshot()
} catch (error) {
  console.error('LedgerFlow health check failed:', error.cause?.code ?? error.message)
  console.error('Check docker compose ps, application logs and the configured APP_PORT.')
  process.exitCode = 1
}
