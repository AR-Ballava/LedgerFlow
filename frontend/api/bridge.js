// This function is deployed by Vercel only. Docker serves the API directly.
const routes = {
  GET: /^(overview|events|reconciliation(?:\/(?:export|[a-f0-9-]{36}))?|readiness)$/,
  POST: /^(accounts|funding|payments|payments\/[a-f0-9-]{36}\/simulate|events\/\d+\/replay|reconciliation|webhooks)$/
}
const noStore = { 'Cache-Control': 'private, no-store' }
const failure = (status, message) => Response.json({ message }, { status, headers: noStore })

export async function forward(request, origin, send = fetch) {
  const source = new URL(request.url)
  const route = source.searchParams.get('route') ??
    (source.pathname === '/actuator/health/readiness' ? 'readiness' : source.pathname.slice(5))
  if (!routes[request.method]?.test(route)) return failure(404, 'Unknown API route.')
  if (!/^https:\/\/[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com$/.test(origin))
    return failure(503, 'The AWS API is not configured on this deployment.')

  const target = new URL(route === 'readiness' ? '/actuator/health/readiness' : '/api/' + route, origin)
  for (const key of ['day', 'page', 'pending']) {
    if (source.searchParams.has(key)) target.searchParams.set(key, source.searchParams.get(key))
  }
  const headers = new Headers()
  for (const key of ['authorization','idempotency-key','content-type','x-timestamp','x-signature']) {
    if (request.headers.has(key)) headers.set(key, request.headers.get(key))
  }
  // Never reserialize provider payloads. Signatures cover each original byte.
  const body = request.method === 'POST' ? await request.arrayBuffer() : undefined
  if (body && body.byteLength > (route === 'reconciliation' ? 1048576 : 8192))
    return failure(413, 'Request too large.')
  try {
    const upstream = await send(target, {
      method: request.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(20000)
    })
    const responseHeaders = new Headers(noStore)
    for (const key of ['content-type','retry-after']) {
      if (upstream.headers.has(key)) responseHeaders.set(key, upstream.headers.get(key))
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders })
  } catch {
    return failure(502, 'The AWS API is unreachable. Check the payment status before retrying.')
  }
}

export default {
  fetch(request) {
    return forward(request, process.env.LEDGERFLOW_API_ORIGIN)
  }
}
