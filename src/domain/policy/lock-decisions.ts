import { MAX_PENDING_INVITES } from '../constants'
import type { LockKey, MemberId } from '../schemas/crypto.schema'
import { lockKindSchema } from '../schemas/message.schema'
import type { LockDecision, LockEntry, LockKind } from '../schemas/message.schema'
import { lockDeciders } from './lock-authority'
import { isLockable, mayManageLocks } from './roles'
import type { GroupRoles } from './roles'
import type { LockHeard, Lockable, LocksHeard } from './visit-locks'

/** Both kinds of lock, in the order they are worked out. */
export const LOCK_KINDS: readonly LockKind[] = lockKindSchema.options

/** A lock set or lifted, before it has a time: what a phone is asked to decide. */
export interface LockChoice {
  readonly key: LockKey
  /** Which lock: visits always shared, or no pausing. */
  readonly kind: LockKind
  readonly locked: boolean
  /**
   * When it was decided, where it is someone else's decision the owner takes over (`decidedBy`):
   * it keeps that time. A decision made now has none.
   */
  readonly at?: string
}

/** A lock decision, and who made it. */
export interface Decided {
  readonly from: MemberId
  readonly decision: LockDecision
}

/**
 * One sender's own decisions of one kind, as their newest settings carried them. An entry from
 * before pause locks, or from settings without them, holds none of that kind.
 */
export function decisionsOf(entry: LockEntry, kind: LockKind): readonly LockDecision[] {
  return kind === 'visits' ? entry.decisions : (entry.pauseDecisions ?? [])
}

/**
 * Whether `a` decides over `b`: decided later, or at the same time, the owner's, then the one from
 * the lower id, so every phone holding the two picks the same. Of one sender's two decisions at
 * one time, the first it lists stands.
 */
function decidesOver(a: Decided, b: Decided, ownerId: MemberId): boolean {
  const later = Date.parse(a.decision.at) - Date.parse(b.decision.at)
  if (later !== 0) return later > 0
  if (a.from === b.from) return false
  if (a.from === ownerId || b.from === ownerId) return a.from === ownerId
  return a.from < b.from
}

/**
 * The decision that says whether `target` is locked, of one kind: of every decision of that kind
 * about them (by id, or by the key of the invite they joined with) from those who may decide it
 * (`lockDeciders`), the latest. Each sender's decisions are its own, each with its own time:
 * nobody's decision about someone else is restated, and so none can stand over another's by being
 * restated later. Undefined when there is none.
 */
export function decisionAbout(
  target: Lockable,
  ledger: readonly LockEntry[],
  roles: GroupRoles,
  kind: LockKind,
): Decided | undefined {
  const deciders = lockDeciders(target.id, roles)
  const about = (key: LockKey) => key === target.id || key === target.joinedWith
  // Settings that list only what they lock decide everyone they leave out free (`listsEveryLock`).
  // They list only whose visits are always shared, and say nothing of pausing.
  const unlisted = (entry: LockEntry) =>
    kind === 'visits' && entry.listsEveryLock
      ? [{ key: target.id, locked: false, at: entry.sentAt }]
      : []
  return ledger
    .filter((entry) => deciders.includes(entry.from))
    .flatMap((entry) => {
      const named = decisionsOf(entry, kind).filter((d) => about(d.key))
      const decisions = named.length > 0 ? named : unlisted(entry)
      return decisions.map((decision) => ({ from: entry.from, decision }))
    })
    .reduce<Decided | undefined>(
      (best, next) => (best && !decidesOver(next, best, roles.ownerId) ? best : next),
      undefined,
    )
}

/**
 * Whether someone is locked, of one kind: their visits always shared, or unable to pause. They
 * can be locked at all (`isLockable`), and the decision that says so (`decisionAbout`) locks them.
 * With none, they are not.
 */
export function isLockedBy(
  member: Lockable,
  ledger: readonly LockEntry[],
  roles: GroupRoles,
  kind: LockKind,
): boolean {
  return (
    isLockable(member.id, roles) &&
    decisionAbout(member, ledger, roles, kind)?.decision.locked === true
  )
}

/** The keys some decision of a kind from anyone who may set locks names that are nobody's. */
function inviteKeys(
  ledger: readonly LockEntry[],
  roles: GroupRoles,
  members: readonly Lockable[],
  kind: LockKind,
) {
  const isMembers = (key: LockKey) => members.some((m) => m.id === key || m.joinedWith === key)
  const keys = ledger
    .filter((entry) => mayManageLocks(entry.from, roles))
    .flatMap((entry) => decisionsOf(entry, kind).map((decision) => decision.key))
  return [...new Set(keys)].filter((key) => !isMembers(key))
}

/**
 * Who is locked, of one kind, as it stands, for the screens: each member `isLockedBy` says, by id,
 * and the invites whose latest decision locks them, the newest of those as many as there can be
 * open invites.
 */
export function effectiveLocks(
  ledger: readonly LockEntry[],
  roles: GroupRoles,
  members: readonly Lockable[],
  kind: LockKind,
): LockKey[] {
  const locked = members.filter((member) => isLockedBy(member, ledger, roles, kind))
  const invites = inviteKeys(ledger, roles, members, kind)
    .map((key) => decisionAbout({ id: key }, ledger, roles, kind))
    .filter((d): d is Decided => d !== undefined && d.decision.locked)
    .sort((a, b) => Date.parse(a.decision.at) - Date.parse(b.decision.at))
    .slice(-MAX_PENDING_INVITES)
  return [...invites.map((d) => d.decision.key), ...locked.map((member) => member.id)]
}

/**
 * Every key whose lock `sender`'s decisions decide now, of both kinds, how it stands, and since
 * when: what the owner takes over as its own before `sender` loses their say, so that no lock
 * changes with it.
 *
 * Each keeps the time it was decided. The owner's phone may hold an old decision of theirs, a
 * later one kept from it: taken over as of now, a lock they had since lifted would be set again
 * on the phone that heeded the lift. As old as it was, it is turned away there like any other
 * old lock (`withLockHeard`), and where it is what that phone last heeded, nothing changes.
 */
export function decidedBy(
  sender: MemberId,
  ledger: readonly LockEntry[],
  roles: GroupRoles,
  members: readonly Lockable[],
): LockChoice[] {
  return LOCK_KINDS.flatMap((kind) => {
    const invites = inviteKeys(ledger, roles, members, kind).map((id) => ({ id }))
    return [...members, ...invites].flatMap((target) => {
      const decided = decisionAbout(target, ledger, roles, kind)
      if (decided?.from !== sender) return []
      const { locked, at } = decided.decision
      return [{ key: target.id, kind, locked, at }]
    })
  })
}

/** When no decision was made: earlier than any, so that it never stands over one. */
const NEVER = new Date(0).toISOString()

/**
 * What a sync tells this phone of its own person's locks, each kind on its own (`withLockHeard`):
 * that none can hold, for the owner and an admin the owner exempted; else what the decision that
 * says so says, when it was made, and by whom.
 *
 * With no decision that counts, they are not locked, as every other phone holding the same says:
 * as of no time at all, so that this lifts a lock only once whoever set it has no say, and never
 * stands over a decision.
 *
 * While the owner's settings for the list of admins this phone holds are still to come
 * (`waiting`, `powersInForce`), what this phone knew stands (null), of both kinds: until then
 * nobody's say but the owner's counts here, and a decision that counts for nothing now may count
 * again.
 */
export function ownLocksHeard(
  self: Lockable,
  ledger: readonly LockEntry[],
  roles: GroupRoles,
  waiting: boolean,
): LocksHeard | null {
  // Whatever the ledger holds: with nobody but the owner counting for now, an old decision of
  // the owner's would stand over a later one of an admin whose say is only held up, and what it
  // lifted would not be set again when their say came back. And before asking whether they can
  // be locked at all: while waiting, what this phone holds of the owner's powers may be an old
  // statement the relay chose to hand over, and an exemption since taken back would lift a lock
  // that nothing sets again.
  if (waiting) return null
  const deciders = lockDeciders(self.id, roles)
  const senders = ledger.map(({ from, sentAt }) => ({ from, sentAt }))
  const heard = (kind: LockKind): LockHeard => {
    if (!isLockable(self.id, roles)) return { exempt: true }
    const decided = decisionAbout(self, ledger, roles, kind)
    const { locked, at } = decided?.decision ?? { locked: false, at: NEVER }
    return { locked, asOf: at, from: decided?.from ?? roles.ownerId, deciders, senders }
  }
  return { visits: heard('visits'), pause: heard('pause') }
}
