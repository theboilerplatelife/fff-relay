import { MAX_GROUP_MEMBERS, MAX_VISIT_LOCKS } from '../constants'
import type { LockKey, MemberId } from '../schemas/crypto.schema'
import type {
  LockDecision,
  LockDecisionEntry,
  LockPowerEntry,
  LockPowers,
} from '../schemas/message.schema'

/** What fills a list out: shaped like a key, and nobody's. */
const FILLER: LockKey = 'A'.repeat(43)

/**
 * Whose visits are always shared, as the owner of a group with no list of admins sends it, as
 * builds from before admins read it: always `MAX_VISIT_LOCKS` long, the rest filled out, the newest
 * kept where there are more. Naming one more key then leaves the settings that carry it the same
 * size, so the relay cannot tell from them that the list changed, nor whether it names anyone.
 */
export function filledVisitLocks(locks: readonly LockKey[]): LockKey[] {
  const named = namedKeys(locks)
  const real = named.slice(Math.max(0, named.length - MAX_VISIT_LOCKS))
  return [...real, ...Array<LockKey>(MAX_VISIT_LOCKS - real.length).fill(FILLER)]
}

/** The keys a list as received really names, without what filled it out. */
export function namedKeys(keys: readonly LockKey[]): LockKey[] {
  return keys.filter((key) => key !== FILLER)
}

/** What the owner lets one admin do with locks, as the one letter after their id says. */
const MAY_LOCK = 'h'
const UNLOCKABLE = 'x'
const BOTH = 'b'
/** What fills the list of lock powers out: the filler key, with a letter of its own. */
const FILLER_POWER: LockPowerEntry = `${FILLER}${MAY_LOCK}`

/**
 * The owner's two lists as its settings carry them: one list, one entry for each admin on either,
 * their id and one letter: `h` may set and lift locks, `x` cannot be locked, `b` both. An admin on
 * neither, as every admin starts, is not named. It is always `MAX_GROUP_MEMBERS` long, filled
 * out, and every entry is the same length, so the size of the settings says nothing of who is
 * on it, nor how many. One list of entries one letter longer than a key costs half of two lists
 * of keys, each filled out; settings for a full group must still fit in one box.
 */
export function lockPowersToSend(
  lockHolders: readonly MemberId[],
  lockExempt: readonly MemberId[],
): LockPowerEntry[] {
  const ids = namedKeys([...new Set([...lockHolders, ...lockExempt])])
  const entries = ids.map((id) => {
    const mayLock = lockHolders.includes(id)
    const unlockable = lockExempt.includes(id)
    return `${id}${mayLock && unlockable ? BOTH : mayLock ? MAY_LOCK : UNLOCKABLE}`
  })
  const real = entries.slice(Math.max(0, entries.length - MAX_GROUP_MEMBERS))
  return [...real, ...Array<LockPowerEntry>(MAX_GROUP_MEMBERS - real.length).fill(FILLER_POWER)]
}

/**
 * The owner's two lists from the one its settings carried, without what filled it out. Each
 * entry has been checked already (`lockPowerEntrySchema`). An id named twice goes by the first
 * entry that names it, and the later ones count for nothing: a list read twice, or by two phones,
 * says the same whatever is appended to it.
 */
export function lockPowersHeard(
  entries: readonly LockPowerEntry[],
): Pick<LockPowers, 'lockHolders' | 'lockExempt'> {
  const lockHolders: MemberId[] = []
  const lockExempt: MemberId[] = []
  const seen = new Set<MemberId>([FILLER])
  for (const entry of entries) {
    const id = entry.slice(0, FILLER.length)
    const power = entry.slice(FILLER.length)
    if (seen.has(id)) continue
    seen.add(id)
    if (power !== UNLOCKABLE) lockHolders.push(id)
    if (power !== MAY_LOCK) lockExempt.push(id)
  }
  return { lockHolders, lockExempt }
}

/** Whether a decision locks or lifts, as the letter after its key says. */
const LOCKED = 'l'
const UNLOCKED = 'u'
/** How many characters a decision's time takes: milliseconds in base 36, up to the year 5188. */
const TIME_LENGTH = 9
const LATEST_TIME = 36 ** TIME_LENGTH - 1
/** What fills the list of decisions out: the filler key, lifting, at no time at all. */
const FILLER_DECISION: LockDecisionEntry = `${FILLER}${UNLOCKED}${'0'.repeat(TIME_LENGTH)}`

/**
 * A sender's own lock decisions of one kind as its settings carry them: one entry each, the key, a
 * letter for locked or not, and the time, always `MAX_VISIT_LOCKS` entries and every one the same
 * length, so their size says nothing of how many there are, nor which way they go. Where there are
 * more, the last are kept: a sender has one per member and open invite, which is never more.
 */
export function lockDecisionsToSend(decisions: readonly LockDecision[]): LockDecisionEntry[] {
  const entries = decisions
    .filter((decision) => decision.key !== FILLER)
    .map(({ key, locked, at }) => {
      const time = Math.min(Math.max(Date.parse(at), 0), LATEST_TIME)
      return `${key}${locked ? LOCKED : UNLOCKED}${time.toString(36).padStart(TIME_LENGTH, '0')}`
    })
  const real = entries.slice(Math.max(0, entries.length - MAX_VISIT_LOCKS))
  const filler = Array<LockDecisionEntry>(MAX_VISIT_LOCKS - real.length).fill(FILLER_DECISION)
  return [...real, ...filler]
}

/**
 * The decisions one sender's settings carried, without what filled them out. Each entry has been
 * checked already (`lockDecisionEntrySchema`). A key named twice goes by the first entry that
 * names it, and the later ones count for nothing.
 */
export function lockDecisionsHeard(entries: readonly LockDecisionEntry[]): LockDecision[] {
  const seen = new Set<LockKey>([FILLER])
  return entries.flatMap((entry) => {
    const key = entry.slice(0, FILLER.length)
    if (seen.has(key)) return []
    seen.add(key)
    const locked = entry.charAt(FILLER.length) === LOCKED
    const at = new Date(parseInt(entry.slice(FILLER.length + 1), 36)).toISOString()
    return [{ key, locked, at }]
  })
}
