import type { LockKey, MemberId } from '../schemas/crypto.schema'
import type { LockEntry, LockPowers } from '../schemas/message.schema'
import { newerKept } from './kept-latest'
import { isAdminOf, mayManageLocks } from './roles'
import type { GroupRoles } from './roles'

/** Who runs the group: its owner, and the admins named in the list every phone has checked. */
export type Runners = Pick<GroupRoles, 'ownerId' | 'admins'>

/** What tells a phone which of the owner's lock powers it may go by. */
export interface PowersContext {
  /** The version of the owner's list of admins the phone holds: 0 with none. */
  readonly charterVersion: number
  /** Whether it is the owner's own phone. */
  readonly ownersPhone: boolean
}

/**
 * Whether the owner's lock powers, as a phone keeps them, were made under an older list of admins
 * than the one it holds: the owner has named or un-named someone since, or renewed the list, and
 * its settings for the list as it now stands have not reached this phone.
 */
export function powersOutOfDate(powers: LockPowers | undefined, charterVersion: number): boolean {
  return powers !== undefined && powers.under < charterVersion
}

/**
 * The owner's lock powers a phone goes by. Powers made under an older list of admins than the one
 * it holds are in force on no phone but the owner's: until the owner's settings for that list
 * arrive, nobody but the owner may set locks, and every admin can be locked. Otherwise an admin
 * taken off and named again, meant to start afresh, would still hold what they held before on a
 * phone that the owner's settings since were kept from; and a relay can keep a phone from ever
 * seeing the list of admins without them. On the owner's own phone they are always in force: it
 * made them, and settings it sent without them would take every admin's powers away.
 */
export function powersInForce(
  powers: LockPowers | undefined,
  context: PowersContext,
): LockPowers | undefined {
  const inForce = context.ownersPhone || !powersOutOfDate(powers, context.charterVersion)
  return inForce ? powers : undefined
}

/**
 * What everyone in the group may do with locks, as a phone takes it: the owner and the admins
 * from the list it has checked, and the two lists about locks from the owner's powers in force on
 * it (`powersInForce`). With none, no admin may set locks and every admin can be locked.
 */
export function rolesWith(
  runners: Runners,
  powers: LockPowers | undefined,
  context: PowersContext,
): GroupRoles {
  const inForce = powersInForce(powers, context)
  return {
    ...runners,
    lockHolders: inForce?.lockHolders ?? [],
    lockExempt: inForce?.lockExempt ?? [],
  }
}

/**
 * What a phone holds of lock decisions after a sync: for each of those who run the group, the
 * decisions the newest of their settings it has taken carried (`newerKept`), replaced whole by
 * later ones, since a sender's settings always carry every decision of its own. Those who no
 * longer run the group are dropped: nothing they decided counts any more, and if they are named
 * again they start afresh.
 */
export function withLockEntries(
  ledger: readonly LockEntry[],
  heard: readonly LockEntry[],
  own: LockEntry | undefined,
  runners: Runners,
  now: Date,
): LockEntry[] {
  const senders = new Set([...ledger, ...heard, ...(own ? [own] : [])].map((entry) => entry.from))
  return [...senders]
    .filter((from) => isAdminOf(from, runners))
    .flatMap((from) => {
      const kept = newerKept(
        ledger.find((entry) => entry.from === from),
        heard.filter((entry) => entry.from === from),
        own?.from === from ? own : undefined,
        now,
      )
      return kept ? [kept] : []
    })
}

/**
 * Whose decisions may decide whether `key` is locked: the owner, and every admin the owner lets
 * set locks, but never `key` itself. A lock its holder could lift would hold nothing.
 */
export function lockDeciders(key: LockKey, roles: GroupRoles): MemberId[] {
  return [roles.ownerId, ...roles.admins].filter((id) => id !== key && mayManageLocks(id, roles))
}
