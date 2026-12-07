import { WAKE_DEADLINE_MS } from './sender'
import type { HttpPost } from './sender'

/** A POST through fetch, given up on when a wake-up's deadline would have passed anyway. */
export const fetchPost: HttpPost = async (url, headers, body) => {
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(WAKE_DEADLINE_MS),
  })
  return { status: response.status, body: await response.text() }
}
