import { MAX_CLOCK_SKEW_MS, MAX_VISIT_LOCKS } from '../constants'
import type { InviteId, LockKey, MemberId } from '../schemas/crypto.schema'
import type { LockKind } from '../schemas/message.schema'
import type { VisitState } from '../schemas/visit.schema'
import { filledKeys } from './filled-lists'

/**
 * Whose visits are always shared, as the owner of a group with no list of admins sends it, as
 * builds from before admins read it: `MAX_VISIT_LOCKS` long.
 */
export function filledVisitLocks(locks: readonly LockKey[]): LockKey[] {
  return filledKeys(locks, MAX_VISIT_LOCKS)
}

/** How a lock decision can name a member: by their id, or by the invite they joined with. */
export interface Lockable {
  readonly id: MemberId
  /** The id of the invite they joined with, where their phone has said. */
  readonly joinedWith?: InviteId | undefined
}

/**
 * What a sync learned of one of this member's locks. Either what the decision that decides it
 * says (`decisionAbout`), or that no lock can hold on this phone at all: its person is the owner,
 * or an admin the owner exempted.
 */
export type LockHeard =
  | {
      /** Whether they are locked: their visits always shared, or unable to pause. */
      readonly locked: boolean
      /**
       * When the lock decision those settings carry was made (`lockEntrySchema`): what they are
       * held to, not when they were sent.
       */
      readonly asOf: string
      /** Who sent them. */
      readonly from: MemberId
      /** Everyone whose settings may decide this member's lock now: see `lockDeciders`. */
      readonly deciders: readonly MemberId[]
      /**
       * Whose settings this phone holds, and when each was sent. It tells who sent the settings
       * a phone heeded before it noted the sender: a build from before kept only their time.
       */
      readonly senders: readonly { readonly from: MemberId; readonly sentAt: string }[]
    }
  | { readonly exempt: true }

/** What a sync learned of both of this member's locks; see `ownLocksHeard`. */
export type LocksHeard = { readonly [K in LockKind]: LockHeard }

/** What this phone keeps of one of its own locks, whichever kind. */
interface LockRecord {
  readonly lockedFrom?: string | undefined
  readonly heardAt?: string | undefined
  readonly heardFrom?: MemberId | undefined
}

/** One kind's record, as the visit state keeps it: the visit lock's came first, by other names. */
function recordOf(state: VisitState, kind: LockKind): LockRecord {
  return kind === 'visits'
    ? { lockedFrom: state.lockedFrom, heardAt: state.lockHeardAt, heardFrom: state.lockHeardFrom }
    : {
        lockedFrom: state.pauseLockedFrom,
        heardAt: state.pauseHeardAt,
        heardFrom: state.pauseHeardFrom,
      }
}

/** The visit state with one kind's record replaced; a part that is undefined is left out. */
function withRecord(state: VisitState, kind: LockKind, record: LockRecord): VisitState {
  const set = <K extends string>(key: K, value: string | undefined) =>
    value === undefined ? {} : ({ [key]: value } as Record<K, string>)
  if (kind === 'visits') {
    const { lockedFrom: _l, lockHeardAt: _a, lockHeardFrom: _f, ...rest } = state
    return {
      ...rest,
      ...set('lockHeardAt', record.heardAt),
      ...set('lockHeardFrom', record.heardFrom),
      ...set('lockedFrom', record.lockedFrom),
    }
  }
  const { pauseLockedFrom: _l, pauseHeardAt: _a, pauseHeardFrom: _f, ...rest } = state
  return {
    ...rest,
    ...set('pauseHeardAt', record.heardAt),
    ...set('pauseHeardFrom', record.heardFrom),
    ...set('pauseLockedFrom', record.lockedFrom),
  }
}

/**
 * What one kind's record becomes on hearing `heard`, by the rules of `withLockHeard`; null when
 * nothing changes. `legacy`: whether a record saved before its sender was noted may be matched to
 * settings this phone holds. Only the visit lock was ever kept that way: no build kept a pause
 * lock without its sender.
 */
function heeded(
  record: LockRecord,
  heard: LockHeard,
  now: Date,
  legacy: boolean,
): LockRecord | null {
  if ('exempt' in heard) {
    // Lifted whatever the settings say and whenever they were sent: this phone does not wait
    // for settings that no longer name it, which a relay could hold back.
    return record.lockedFrom === undefined ? null : { ...record, lockedFrom: undefined }
  }
  const asOf = Date.parse(heard.asOf)
  if (asOf > now.getTime() + MAX_CLOCK_SKEW_MS) return null
  // A state saved before the sender was noted holds only when the settings it heeded were sent:
  // whoever this phone holds settings from at that very time sent them. With nobody found, the
  // lock is held to its time as before, whoever decides.
  const fromBefore = legacy && record.heardFrom === undefined
  const last =
    record.heardFrom ??
    (fromBefore ? heard.senders.find((s) => s.sentAt === record.heardAt)?.from : undefined)
  // That is a guess: the build that saved such a state heeded the newest settings from anyone,
  // each carrying the whole list of locks, so the settings found may only have repeated a lock
  // the owner set. It is acted on only once this phone holds settings from someone who decides
  // the lock now. Until then nothing says the lock was not theirs, and it is held to its time.
  const decidersHeard = heard.senders.some((s) => heard.deciders.includes(s.from))
  const lastStillDecides =
    last === undefined || heard.deciders.includes(last) || (fromBefore && !decidersHeard)
  const heardBefore = record.heardAt !== undefined && asOf <= Date.parse(record.heardAt)
  if (heardBefore && (lastStillDecides || heard.locked)) return null
  // Older settings that lift the lock do not move back the time the next ones are held to: a
  // relay could otherwise follow them with settings from in between that set it again.
  return {
    heardAt: heardBefore ? record.heardAt : heard.asOf,
    heardFrom: heard.from,
    lockedFrom: heard.locked ? (record.lockedFrom ?? now.toISOString()) : undefined,
  }
}

/**
 * This phone's own visit state after hearing one of its person's locks: whether their visits are
 * always shared, or whether they cannot pause. It remembers since when, and forgets that once the
 * lock is lifted. Each kind has a record of its own, kept by the same rules.
 *
 * Only settings carrying a lock decision made after the last one heeded count (`asOf`, which
 * settings sent again keep from the decision they repeat), and none stamped in the future. A relay
 * could otherwise serve old settings again and bring back a lock that was lifted: sharing visits
 * the member had chosen to keep, or taking their pause away.
 * Null, when a sync read no settings, changes nothing.
 *
 * But once whoever sent the settings last heeded can no longer decide this lock (the owner took
 * their lock powers away, or took them off the admins, or changed the list of admins and its
 * settings for the new one have not arrived: `powersInForce`), what decides it are settings from
 * someone else, which can be older. Those count, whenever they were sent, where they lift the
 * lock, and only there, and the time the next settings are held to stays where it was. Older
 * settings never set one: the owner's phone sends the new list of admins and then, in a second
 * step, the settings that carry the locks as they stand, and a relay that
 * handed over the first and held back the second would leave this phone with settings of the
 * owner's from before the lock was lifted. So a lock still takes settings sent after the last
 * ones heeded, as ever. What that costs: an owner whose clock is behind that admin's, and who
 * locks this person within that difference of taking the admin off, is not heeded until they
 * send settings stamped later.
 *
 * On a phone whose person cannot be locked, any lock it held is lifted, and what it last heeded is
 * kept, so settings from before still cannot bring a lock back if that changes.
 */
export function withLockHeard(
  state: VisitState,
  heard: LockHeard | null,
  now: Date,
  kind: LockKind,
): VisitState {
  if (heard === null) return state
  const next = heeded(recordOf(state, kind), heard, now, kind === 'visits')
  return next === null ? state : withRecord(state, kind, next)
}

/** This phone's own visit state after hearing both of its person's locks; null changes nothing. */
export function withLocksHeard(state: VisitState, heard: LocksHeard | null, now: Date): VisitState {
  if (heard === null) return state
  return withLockHeard(withLockHeard(state, heard.visits, now, 'visits'), heard.pause, now, 'pause')
}
