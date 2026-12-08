import { isAllowedRelayUrl } from '@domain/index'
import type { WakeOutcome } from '@domain/index'
import { createExpoWake } from './expo'
import { createForwardingWake } from './forward-client'
import { withDeadline } from './sender'
import type { HttpPost, PushSender } from './sender'

export type Environment = Readonly<Record<string, string | undefined>>

/** The forwarder a relay without push access of its own uses, unless it is told another. */
export const DEFAULT_WAKE_FORWARDER = 'https://fff-relay.netlify.app'
/** What `FFF_WAKE_FORWARDER` is set to, to forward nothing. */
const FORWARDING_OFF = 'off'

const gone = (): Promise<WakeOutcome> => Promise.resolve('gone')

/**
 * Where to forward wake-ups to: FFF's forwarder unless `FFF_WAKE_FORWARDER` names another, over
 * HTTPS (plain HTTP only on the machine itself), and none when it is `off`, or not an address
 * that can be used: a relay is never sent somewhere its operator did not mean.
 */
function forwarderAddress(value: string | undefined): string | null {
  const given = value?.trim() ?? ''
  if (given === '') return DEFAULT_WAKE_FORWARDER
  if (given.toLowerCase() === FORWARDING_OFF) return null
  return isAllowedRelayUrl(given) ? given : null
}

/**
 * Builds the wake-up sender from the relay's environment.
 *
 * With `FFF_EXPO_ACCESS_TOKEN`, the relay holds the app's push access, as FFF's does: it takes
 * phones' push tokens and wakes them through Expo itself.
 *
 * Without it, it takes push tokens sealed for FFF's forwarder instead, which it cannot read, and
 * passes them to the forwarder to wake the phone (`FFF_WAKE_FORWARDER`). With forwarding off too
 * there is no sender: the relay offers no wake-ups and refuses push tokens, and alerts still
 * arrive, but only when each phone next syncs on its own.
 */
export function pushSenderFromEnvironment(env: Environment, post: HttpPost): PushSender | null {
  const accessToken = env['FFF_EXPO_ACCESS_TOKEN']?.trim()
  if (accessToken) {
    const expo = withDeadline(createExpoWake(accessToken, post))
    return {
      services: ['expo'],
      wake: (token) => (token.service === 'expo' ? expo(token) : gone()),
    }
  }
  const forwarder = forwarderAddress(env['FFF_WAKE_FORWARDER'])
  if (forwarder === null) return null
  const forward = withDeadline(createForwardingWake(forwarder, post))
  return {
    services: ['forwarded'],
    wake: (token) => (token.service === 'forwarded' ? forward(token) : gone()),
  }
}
