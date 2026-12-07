import type { PushService, PushToken } from '@domain/index'

/**
 * What became of a wake-up. `gone` means the token no longer reaches a phone (the app was
 * removed, or the token was replaced), so the relay forgets it.
 */
export type WakeOutcome = 'sent' | 'gone' | 'failed'

/**
 * Sends content-free wake-ups. A wake-up carries no name, place or location: it only asks
 * the phone to sync, and the phone works out anything worth showing from what it decrypts.
 */
export interface PushSender {
  /** The push services this relay has credentials for. */
  readonly services: readonly PushService[]
  /** Never throws: a wake-up that cannot be sent is `failed`, and the next one may work. */
  wake(token: PushToken): Promise<WakeOutcome>
}

export interface HttpResponse {
  readonly status: number
  readonly body: string
}

/** A POST to a push service. */
export type HttpPost = (
  url: string,
  headers: Readonly<Record<string, string>>,
  body: string,
) => Promise<HttpResponse>

/**
 * How long one wake-up may take before it counts as failed. The sync that caused it waits
 * for it, and must still answer well within the host's time limit for a request.
 */
export const WAKE_DEADLINE_MS = 4000

/** Gives `wake` a deadline, and turns anything it throws into `failed`. */
export function withDeadline(
  wake: (token: PushToken) => Promise<WakeOutcome>,
  deadlineMs = WAKE_DEADLINE_MS,
): (token: PushToken) => Promise<WakeOutcome> {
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
