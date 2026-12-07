import { REQUEST_HEADER } from '@domain/index'
import type { Relay } from '../relay'

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  // The headers that sign a request, whatever they are called.
  'access-control-allow-headers': ['content-type', ...Object.values(REQUEST_HEADER)].join(', '),
  'access-control-max-age': '86400',
} as const

const RESPONSE_HEADERS = {
  ...CORS_HEADERS,
  'content-type': 'application/json',
  'cache-control': 'no-store',
} as const

/** Adapts the relay to the standard Request/Response used by serverless hosts. */
export async function handleWebRequest(relay: Relay, request: Request): Promise<Response> {
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  try {
    const response = await relay({
      method: request.method,
      path: new URL(request.url).pathname,
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
    })
    return new Response(response.body, { status: response.status, headers: RESPONSE_HEADERS })
  } catch {
    const body = JSON.stringify({ code: 'internal', error: 'The relay could not handle that' })
    return new Response(body, { status: 500, headers: RESPONSE_HEADERS })
  }
}
