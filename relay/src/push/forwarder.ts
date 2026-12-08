import { DEFAULT_FORWARDED_WAKES_PER_DAY, decodeBase64Url } from '@domain/index'
import type { ExpoPushToken, WakeOutcome } from '@domain/index'
import { wakeForwarderKeys } from '@infrastructure/crypto/wake-seal'
import type { WakeForwarderKeys } from '@infrastructure/crypto/wake-seal'
import { setting } from '../entry/setting'
import type { Environment } from './config'
import { createExpoWake } from './expo'
import { withDeadline } from './sender'
import type { HttpPost } from './sender'

const SEED_BYTES = 32
/**
 * How long the forwarder gives Expo to take a wake-up: less than the asking relay gives the whole
 * forward (`WAKE_DEADLINE_MS`), so that it hears what became of it before it gives up waiting.
 */
const FORWARDER_SEND_DEADLINE_MS = 3000
/** How often one running copy of the relay looks whether the forwarder's notes need tidying. */
const TIDY_CHECK_MS = 60 * 60 * 1000

/**
 * FFF's wake-up forwarder, on a relay that holds the app's push access: it opens push tokens
 * sealed for it and wakes the phones they name, for relays without push access of their own
 * (`forward.handler.ts`).
 */
export interface Forwarder {
  /**
   * The keys sealed tokens are opened with, by key id: the current one and, while phones move
   * over to a new one, the one before it.
   */
  readonly keys: ReadonlyMap<string, WakeForwarderKeys>
  /** The current keys, whose tag key every token is hashed with, whichever key it was sealed to. */
  readonly current: WakeForwarderKeys
  /** The most wake-ups it sends in a UTC day, for every relay together. */
  readonly dailyCap: number
  /** Sends a phone the same empty wake-up as the relay sends its own. */
  readonly wake: (token: ExpoPushToken) => Promise<WakeOutcome>
  /** True at most once an hour in each running copy: time to look whether to tidy. */
  readonly dueForTidy: (now: Date) => boolean
}

/** A 32-byte seed as `npm run relay:wake-key` writes it, or null where the value is not one. */
function seedOf(value: string | undefined): Uint8Array | null {
  const given = value?.trim() ?? ''
  if (given === '') return null
  try {
    const seed = decodeBase64Url(given)
    return seed.length === SEED_BYTES ? seed : null
  } catch {
    return null
  }
}

/**
 * Builds the forwarder from the relay's environment: only on a relay with both the app's push
 * access (`FFF_EXPO_ACCESS_TOKEN`) and the forwarding seed (`FFF_WAKE_FORWARD_KEY`), and with the
 * seed before it while phones move over to a new key (`FFF_WAKE_FORWARD_KEY_PREVIOUS`). Anywhere
 * else, or with a seed that does not read as one, there is none, and the route answers that it
 * does not exist.
 */
export function forwarderFromEnvironment(env: Environment, post: HttpPost): Forwarder | null {
  const accessToken = env['FFF_EXPO_ACCESS_TOKEN']?.trim()
  const seed = seedOf(env['FFF_WAKE_FORWARD_KEY'])
  if (!accessToken || seed === null) return null
  const current = wakeForwarderKeys(seed)
  const previous = seedOf(env['FFF_WAKE_FORWARD_KEY_PREVIOUS'])
  const all = previous === null ? [current] : [current, wakeForwarderKeys(previous)]
  let checked = -Infinity
  return {
    keys: new Map(all.map((keys) => [keys.key.keyId, keys])),
    current,
    dailyCap: setting(env['FFF_WAKE_FORWARD_DAILY_CAP'], DEFAULT_FORWARDED_WAKES_PER_DAY),
    wake: withDeadline(createExpoWake(accessToken, post), FORWARDER_SEND_DEADLINE_MS),
    dueForTidy: (now) => {
      if (now.getTime() - checked < TIDY_CHECK_MS) return false
      checked = now.getTime()
      return true
    },
  }
}
