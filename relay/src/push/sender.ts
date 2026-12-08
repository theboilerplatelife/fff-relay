import type { PushToken, WakeOutcome, WakeService } from '@domain/index'

export type { WakeOutcome } from '@domain/index'

/**
 * Sends content-free wake-ups. A wake-up carries no name, place or location: it only asks
 * the phone to sync, and the phone works out anything worth showing from what it decrypts.
 */
export interface PushSender {
  /**
   * How this relay can wake phones: through Expo, with its own access token, or by forwarding
   * tokens sealed for FFF's forwarder. It takes push tokens of these kinds and no other.
   */
  readonly services: readonly WakeService[]
  /**
   * Never throws: a wake-up that cannot be sent is `failed`, and the next one may work. A token
   * of a kind this relay no longer sends is `gone`, so the relay forgets it and the phone, which
   * restates where to wake it at each sync, gives it one it can use.
   */
  wake(token: PushToken): Promise<WakeOutcome>
}

export interface HttpResponse {
  readonly status: number
  readonly body: string
}

/** A POST to a push service, or to the forwarder. */
export type HttpPost = (
  url: string,
  headers: Readonly<Record<string, string>>,
  body: string,
) => Promise<HttpResponse>

/**
 * How long one wake-up may take before it counts as failed. The sync that caused it waits
 * for it, and must still answer well within the host's time limit for a request. A forwarded
 * wake-up has the same deadline as a whole, the forwarder's own sending included.
 */
export const WAKE_DEADLINE_MS = 4000

/** Gives `wake` a deadline, and turns anything it throws into `failed`. */
export function withDeadline<T>(
  wake: (token: T) => Promise<WakeOutcome>,
  deadlineMs = WAKE_DEADLINE_MS,
): (token: T) => Promise<WakeOutcome> {
  return async (token) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<WakeOutcome>((resolve) => {
      timer = setTimeout(() => resolve('failed'), deadlineMs)
    })
    try {
      return await Promise.race([wake(token), late])
    } catch {
      return 'failed'
    } finally {
      clearTimeout(timer)
    }
  }
}
