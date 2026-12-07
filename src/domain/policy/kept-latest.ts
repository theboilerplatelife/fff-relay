import { MAX_CLOCK_SKEW_MS } from '../constants'
import type { LockPowers } from '../schemas/message.schema'

/** How much later `next` was sent than `kept`. */
const sentAfter = (next: { readonly sentAt: string }, kept: { readonly sentAt: string }) =>
  Date.parse(next.sentAt) - Date.parse(kept.sentAt)

/**
 * Of what a phone holds and what it is offered, the one `after` ranks last. What is offered is
 * never taken over something ranked later, nor when it is stamped further ahead than two clocks
 * may differ. At the same rank, what is held stays, but for what this phone itself has just sent.
 */
function keptLatest<T extends { readonly sentAt: string }>(
  held: T | undefined,
  heard: readonly T[],
  own: T | undefined,
  now: Date,
  after: (next: T, kept: T) => number,
): T | undefined {
  const tooFarAhead = now.getTime() + MAX_CLOCK_SKEW_MS
  const takes = (kept: T | undefined, next: T, isOwn: boolean) => {
    if (Date.parse(next.sentAt) > tooFarAhead) return false
    if (!kept) return true
    const later = after(next, kept)
    return later > 0 || (isOwn && later === 0)
  }
  const fromRelay = heard.reduce((kept, next) => (takes(kept, next, false) ? next : kept), held)
  return own && takes(fromRelay, own, true) ? own : fromRelay
}

/**
 * Of what a phone holds and what it is offered, the one sent last. What is offered is never taken
 * over something sent later, nor when it is stamped further ahead than two clocks may differ: a
 * relay that serves old settings again changes nothing, and settings stamped far ahead cannot
 * hold off the next ones. At the same moment, what is held stays, but for what this phone itself
 * has just sent: that is the newest there is from it.
 */
export function newerKept<T extends { readonly sentAt: string }>(
  held: T | undefined,
  heard: readonly T[],
  own: T | undefined,
  now: Date,
): T | undefined {
  return keptLatest(held, heard, own, now, sentAfter)
}

/**
 * Which of the owner's statements of lock powers a phone keeps: the one made under the latest
 * list of admins, and of those, the one sent last, as `newerKept`. One made under a later list
 * replaces one made under an earlier whatever their times, and never the reverse: settings the
 * owner sends again keep the time they were first sent, and must still stand over powers made
 * before the list of admins changed. None stamped further ahead than two clocks may differ.
 */
export function newerPowersKept(
  held: LockPowers | undefined,
  heard: readonly LockPowers[],
  own: LockPowers | undefined,
  now: Date,
): LockPowers | undefined {
  return keptLatest(held, heard, own, now, (next, kept) => {
    return next.under - kept.under || sentAfter(next, kept)
  })
}
