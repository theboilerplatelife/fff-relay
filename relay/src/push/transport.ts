import { WAKE_DEADLINE_MS } from './sender'
import type { HttpPost } from './sender'

/**
 * A POST through fetch, given up on when a wake-up's deadline would have passed anyway. A redirect
 * is refused, not followed: neither Expo nor a forwarder sends one, and following it would let
 * whoever answers (the forwarder, if it were taken over) send this relay's requests anywhere,
 * its own network included, past the address its operator set (`FFF_WAKE_FORWARDER`). The error
 * it throws makes the wake-up `failed` (`withDeadline`).
 */
export const fetchPost: HttpPost = async (url, headers, body) => {
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(WAKE_DEADLINE_MS),
  })
  return { status: response.status, body: await response.text() }
}
