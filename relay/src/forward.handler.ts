import {
  WAKE_TOKEN_MAX_AGE_MS,
  WAKE_TOKEN_MAX_AHEAD_MS,
  forwardRequestSchema,
  parseJson,
  wakeTokenSchema,
} from '@domain/index'
import type { ForwardRequest, ForwardResponse, WakeToken } from '@domain/index'
import { openWakeToken, wakeTokenTag } from '@infrastructure/crypto/wake-seal'
import { fail } from './errors'
import {
  capReached,
  claimWake,
  countWake,
  refundWake,
  releaseWake,
  tidyForwarder,
} from './forward.repository'
import type { Forwarder } from './push/forwarder'
import type { RelayContext } from './relay'

/**
 * The longest body the forwarder reads: a sealed token of `MAX_SEALED_WAKE_TOKEN_LENGTH` and its
 * key id, as JSON, with room to spare. Anything longer is refused before it is parsed.
 */
export const MAX_FORWARD_BODY_LENGTH = 4096

/**
 * What a sealed token holds, if the forwarder will send to it: sealed to one of its keys, as a
 * phone seals one, no more than `WAKE_TOKEN_MAX_AGE_MS` ago and not dated ahead of its clock by
 * more than `WAKE_TOKEN_MAX_AHEAD_MS`. Null for anything else.
 */
function openToken(forwarder: Forwarder, request: ForwardRequest, now: Date): WakeToken | null {
  const keys = forwarder.keys.get(request.keyId)
  if (keys === undefined) return null
  const plaintext = openWakeToken(request.sealed, keys)
  if (plaintext === null) return null
  const token = wakeTokenSchema.safeParse(parseJson(plaintext))
  if (!token.success) return null
  const age = now.getTime() - Date.parse(token.data.sealedAt)
  return age <= WAKE_TOKEN_MAX_AGE_MS && age >= -WAKE_TOKEN_MAX_AHEAD_MS ? token.data : null
}

/**
 * The wake-up forwarder (`POST /v2/forward`): a relay without push access of its own sends the
 * sealed push token a phone gave it, and the forwarder wakes that phone with the same empty
 * wake-up FFF's relay sends its own. Nobody signs the request; the token, which only a phone and
 * the forwarder can read, is all it carries and all it needs.
 *
 * Junk is refused by its size and shape before any cryptography, and every request once the day's
 * cap is reached, before any cryptography or note. A token that does not open, or
 * was sealed too long ago or dated ahead, is answered `gone`, so the asking relay forgets it until
 * the phone gives it one sealed afresh. One phone is woken at most once a minute: asked again
 * within it, the answer is `sent`, since the phone was woken and will sync, so that no relay can
 * tell from the answer that another relay had the same phone woken. (It comes back a little
 * sooner, with no call to Expo.) At most `dailyCap` phones are woken a day (UTC) in all; beyond
 * that the answer is `failed`, so the relay asks again at the next report. Nothing about a token
 * is logged.
 */
export async function forwardWake(context: RelayContext, body: string): Promise<ForwardResponse> {
  const forwarder = context.forwarder
  if (!forwarder) return fail(404, 'not_found', 'This relay forwards no wake-ups')
  if (body.length > MAX_FORWARD_BODY_LENGTH) {
    return fail(400, 'bad_request', 'Request body is too large')
  }
  const request = forwardRequestSchema.safeParse(parseJson(body))
  if (!request.success) return fail(400, 'bad_request', 'Expected a sealed push token')

  const now = context.now()
  // Past the day's cap nothing is opened or noted: what the forwarder spends and keeps stays
  // bounded by the cap, however many tokens are sent.
  if (await capReached(context.store, now, forwarder.dailyCap)) return { outcome: 'failed' }
  const token = openToken(forwarder, request.data, now)
  if (token === null) return { outcome: 'gone' }
  const tag = wakeTokenTag(token.token, forwarder.current)
  if (!(await claimWake(context.store, tag, now))) return { outcome: 'sent' }
  // A wake-up that is not sent gives its minute back, so the relay's next try is sent, not
  // answered as if it had been, and its slot of the day's cap, so retries spend none of it.
  if (!(await countWake(context.store, now, forwarder.dailyCap))) {
    await releaseWake(context.store, tag, now)
    return { outcome: 'failed' }
  }
  const outcome = await forwarder.wake({
    service: 'expo',
    token: token.token,
    platform: token.platform,
  })
  if (outcome === 'failed') {
    await releaseWake(context.store, tag, now)
    await refundWake(context.store, now)
  }
  return { outcome }
}

/**
 * Has the forwarder remove what it no longer keeps (`tidyForwarder`), after the answer where the
 * host allows it. Looked at once an hour by each running copy of the relay, whatever it is asked,
 * so notes go when they are due even while no wake-up is being forwarded.
 */
export async function tidyForwarderIfDue(context: RelayContext): Promise<void> {
  const now = context.now()
  if (!context.forwarder?.dueForTidy(now)) return
  const tidying = tidyForwarder(context.store, now).catch(() => undefined)
  if (context.defer) context.defer(tidying)
  else await tidying
}
