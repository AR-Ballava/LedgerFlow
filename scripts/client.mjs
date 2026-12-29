import { createHmac, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const { OPERATOR_TOKEN, WEBHOOK_SECRET, APP_PORT = '8180' } = process.env
assert.ok(OPERATOR_TOKEN && WEBHOOK_SECRET, 'Run with node --env-file=.env')
const base = new URL('http://127.0.0.1:' + Number(APP_PORT))

// Localhost only. Refuse redirects so credentials never follow a redirect.
export async function request(path, { body, key, expected = 200 } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  const headers = {}
  if (path === '/api/webhooks') {
    const timestamp = String(Math.floor(Date.now() / 1000))
    headers['X-Timestamp'] = timestamp
    headers['X-Signature'] = createHmac('sha256', WEBHOOK_SECRET)
      .update(timestamp + '.' + raw).digest('hex')
  } else if (path.startsWith('/api/')) {
    headers.Authorization = 'Bearer ' + OPERATOR_TOKEN
  }
  if (key) headers['Idempotency-Key'] = key
  if (raw !== undefined) headers['Content-Type'] = typeof body === 'string' ? 'text/csv' : 'application/json'
  const url = new URL(path, base)
  assert.equal(url.origin, base.origin)
  const response = await fetch(url, {
    method: raw === undefined ? 'GET' : 'POST', headers, body: raw,
    redirect: 'error', signal: AbortSignal.timeout(15000)
  })
  const text = await response.text()
  assert.equal(response.status, expected, path + ' returned HTTP ' + response.status + ' ' + text.slice(0,150))
  return text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text
}

export async function createPair(amount) {
  const suffix = randomUUID().slice(0,12)
  const names = ['Buyer ' + suffix, 'Merchant ' + suffix]
  for (const name of names) await request('/api/accounts', { body: { name } })
  const { accounts } = await request('/api/overview')
  const [payer, payee] = names.map(name => accounts.find(a => a.name === name).id)
  await request('/api/funding', { key: randomUUID(), body: { account: payer, amount } })
  return { payer, payee }
}
