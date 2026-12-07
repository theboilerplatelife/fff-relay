import { createExpoWake } from './expo'
import { withDeadline } from './sender'
import type { HttpPost, PushSender } from './sender'

export type Environment = Readonly<Record<string, string | undefined>>

/**
 * Builds the wake-up sender from the relay's environment. Without `FFF_EXPO_ACCESS_TOKEN`
 * there is none: the relay offers no wake-ups and refuses push tokens, and alerts still
 * arrive, but only when each phone next syncs on its own.
 */
export function pushSenderFromEnvironment(env: Environment, post: HttpPost): PushSender | null {
  const accessToken = env['FFF_EXPO_ACCESS_TOKEN']?.trim()
  if (!accessToken) return null
  return { services: ['expo'], wake: withDeadline(createExpoWake(accessToken, post)) }
}
