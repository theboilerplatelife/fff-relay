import { MAX_CLOCK_SKEW_MS, MAX_HELD_PAIR_KEYS, PAIR_KEY_RENEW_MS } from '../constants'
import type { MemberId } from '../schemas/crypto.schema'
import type { HeldPairKey, PairKeyStore } from '../schemas/pair-key.schema'

/**
 * Whether a pair key made at `issuedAt` is due to be replaced: once it is `PAIR_KEY_RENEW_MS`
 * old, or when it says it was made further ahead than two clocks may differ, as by a clock that
 * was wrong then and has been put right since.
 */
export function isPairKeyDue(issuedAt: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(issuedAt)
  return age >= PAIR_KEY_RENEW_MS || age < -MAX_CLOCK_SKEW_MS
}

/**
 * The members a phone makes a new pair key for now, at most `limit`: first those it holds none
 * for, who get no box from it until it has, then those whose key is due, oldest first, who are
 * sealed for with the old one meanwhile.
 */
export function pairKeysDue(
  out: PairKeyStore['out'],
  others: readonly MemberId[],
  now: Date,
  limit: number,
): MemberId[] {
  const missing = others.filter((id) => out[id] === undefined)
  const due = others
    .flatMap((id) => {
      const held = out[id]
      return held && isPairKeyDue(held.issuedAt, now) ? [{ id, at: Date.parse(held.issuedAt) }] : []
    })
    .sort((a, b) => a.at - b.at)
    .map((key) => key.id)
  return [...missing, ...due].slice(0, Math.max(0, limit))
}

/**
 * The keys a phone keeps from one member once `key` arrives: the newest `MAX_HELD_PAIR_KEYS`, by
 * when they were made, newest first, each once. A key older than those is used for the box that
 * asked for it and not kept.
 */
export function withHeldKey(held: readonly HeldPairKey[], key: HeldPairKey): HeldPairKey[] {
  if (held.some((k) => k.keyId === key.keyId)) return [...held]
  return [...held, key]
    .sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt))
    .slice(0, MAX_HELD_PAIR_KEYS)
}

/** Only what `members` are listed in: keys to and from anyone else are dropped. */
function among<T>(keys: Readonly<Record<MemberId, T>>, members: readonly MemberId[]) {
  return Object.fromEntries(Object.entries(keys).filter(([id]) => members.includes(id)))
}

/**
 * The pair keys kept once the group is `members`: keys to and from someone removed are dropped,
 * so nothing more is sealed for them and nothing they seal is opened.
 */
export function pairKeysAmong(store: PairKeyStore, members: readonly MemberId[]): PairKeyStore {
  return { ...store, out: among(store.out, members), in: among(store.in, members) }
}
