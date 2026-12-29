import test from 'node:test'
import assert from 'node:assert/strict'
import {forward} from '../api/bridge.js'

const origin = 'https://example123.execute-api.ap-south-1.amazonaws.com'
const input = (path, options) => new Request('https://ledgerflow.example/' + path, options)

test('blocks missing, malformed and unlisted destinations', async () => {
  for (const value of [undefined,'http://example.com',origin + '/other',origin + '@invalid.example']) {
    assert.equal((await forward(input('api/overview'), value)).status,503)
  }
  assert.equal((await forward(input('api/bridge?route=../invalid'),origin)).status,404)
})

test('keeps the original webhook bytes and drops cookies', async () => {
  const raw = '{ "outcome": "SETTLED" }\n'
  const response = await forward(input('api/bridge?route=webhooks', {
    method: 'POST', body: raw, headers: { 'X-Signature':'signed', Cookie:'private' }
  }), origin, async (url, options) => {
    assert.equal(url.href, origin + '/api/webhooks')
    assert.equal(new TextDecoder().decode(options.body),raw)
    assert.equal(options.headers.get('x-signature'),'signed')
    assert.equal(options.headers.get('cookie'),null)
    return new Response(null,{status:200})
  })
  assert.equal(response.status,200)
  assert.match(response.headers.get('cache-control'),/no-store/)
})

test('preserves query, token and retry response without exposing upstream cookies', async () => {
  const response = await forward(input('api/overview?page=1&pending=true&ignored=yes', {
    headers:{authorization:'Bearer test'}
  }), origin, async (url, options) => {
    assert.equal(url.href,origin + '/api/overview?page=1&pending=true')
    assert.equal(options.headers.get('authorization'),'Bearer test')
    return new Response('{}',{status:429,headers:{'retry-after':'60','set-cookie':'ignore'}})
  })
  assert.equal(response.status,429)
  assert.equal(response.headers.get('retry-after'),'60')
  assert.equal(response.headers.get('set-cookie'),null)
})

test('readiness and request limits', async () => {
  const result = await forward(input('api/bridge?route=readiness'),origin,async url => {
    assert.equal(url.pathname,'/actuator/health/readiness')
    return Response.json({status:'UP'})
  })
  assert.deepEqual(await result.json(),{status:'UP'})
  assert.equal((await forward(input('api/payments',{method:'POST',body:'x'.repeat(8193)}),origin)).status,413)
})
