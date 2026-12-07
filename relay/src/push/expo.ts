import { z } from 'zod'
import type { PushToken } from '@domain/index'
import type { HttpPost, WakeOutcome } from './sender'

const SEND_URL = 'https://exp.host/--/api/v2/push/send'
/** A wake-up that could not be delivered within this long is no longer worth delivering. */
const WAKE_TTL_S = 15 * 60

const ticketSchema = z.object({
  status: z.enum(['ok', 'error']),
  details: z.object({ error: z.string().optional() }).optional(),
})
const answerSchema = z.object({ data: z.array(ticketSchema).length(1) })

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

/**
 * The one message the relay ever sends: no title, no body, no sound, and data that says only
 * `wake`. An iPhone gets it as a background notification (`_contentAvailable`, which Apple
 * delivers at normal priority); an Android phone as a high-priority data message. Either way
 * nothing is shown: the app's background task runs and syncs.
 */
export function wakeMessage(token: PushToken) {
  return {
    to: token.token,
    data: { wake: '1' },
    ttl: WAKE_TTL_S,
    ...(token.platform === 'ios'
      ? { _contentAvailable: true, priority: 'normal' }
      : { priority: 'high' }),
  }
}

/**
 * Wakes phones through Expo's push service, which holds the app's Apple and Google
 * credentials. The access token proves the relay may send for this app; with Enhanced Push
 * Security turned on in the Expo project, a push token alone is not enough.
 */
export function createExpoWake(
  accessToken: string,
  post: HttpPost,
): (token: PushToken) => Promise<WakeOutcome> {
  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${accessToken}`,
  }
  return async (token) => {
    const response = await post(SEND_URL, headers, JSON.stringify([wakeMessage(token)]))
    const answer = answerSchema.safeParse(parseJson(response.body))
    if (response.status !== 200 || !answer.success) return 'failed'
    const [ticket] = answer.data.data
    if (ticket?.status === 'ok') return 'sent'
    return ticket?.details?.error === 'DeviceNotRegistered' ? 'gone' : 'failed'
  }
}
