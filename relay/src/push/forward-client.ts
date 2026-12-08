import { RELAY_API_PREFIX, forwardResponseSchema, parseJson } from '@domain/index'
import type { ForwardRequest, ForwardedPushToken, WakeOutcome } from '@domain/index'
import type { HttpPost } from './sender'

/** Where a forwarder takes wake-ups to forward, after its address. */
export const FORWARD_PATH = `${RELAY_API_PREFIX}/forward`

/**
 * Has phones woken through a forwarder: the relay sends it the sealed token a phone gave it, as
 * it was given and with nothing else, and the forwarder, which alone can open it, sends the
 * wake-up and says what became of it. Anything but a clear answer is `failed`.
 */
export function createForwardingWake(
  forwarder: string,
  post: HttpPost,
): (token: ForwardedPushToken) => Promise<WakeOutcome> {
  const url = `${forwarder.replace(/\/+$/, '')}${FORWARD_PATH}`
  const headers = { accept: 'application/json', 'content-type': 'application/json' }
  return async ({ keyId, sealed }) => {
    const request: ForwardRequest = { keyId, sealed }
    const response = await post(url, headers, JSON.stringify(request))
    const answer = forwardResponseSchema.safeParse(parseJson(response.body))
    return response.status === 200 && answer.success ? answer.data.outcome : 'failed'
  }
}
