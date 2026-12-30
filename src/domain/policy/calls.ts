import { CALL_CARRY_MS, LOCATION_RETENTION_HOURS, MAX_CLOCK_SKEW_MS } from '../constants'
import type { AlertState } from '../schemas/alerts.schema'
import type {
  CallsState,
  HeardCallKind,
  MemberCall,
  OwnCall,
  SeenCall,
  SharedCall,
} from '../schemas/call.schema'
import type { Location } from '../schemas/location.schema'
import type { GroupMember } from '../schemas/member.schema'
import type { Message } from '../schemas/message.schema'
import { maySee } from './person-alerts'
import { secondsOf } from './times'

/** The word a profile carries (`features`) to say its build shows calls. */
export const CALLS_FEATURE = 'calls'

const MS_PER_SECOND = 1000
/** How long this phone keeps the latest call read from a member: as long as a location is kept. */
const SEEN_RETENTION_MS = LOCATION_RETENTION_HOURS * 60 * 60 * MS_PER_SECOND
/** A call's kind on the wire. A take-back is 2: see `sharedCallSchema`. */
const SENT_KIND = { ok: 0, help: 1 } as const
const TAKEN_BACK = 2
const HEARD_KIND: Readonly<Record<number, HeardCallKind>> = { 0: 'ok', 1: 'help', 2: 'back' }

type LocationMessage = Extract<Message, { kind: 'location' }>

/**
 * Whether this person's call is still carried with their location: until `CALL_CARRY_MS` after
 * the tap, to the second, as the phones that read it count it.
 */
export function isCallCarried(own: OwnCall, now: Date): boolean {
  return now.getTime() < secondsOf(own.at) * MS_PER_SECOND + CALL_CARRY_MS
}

/**
 * The call this person's location carries now: theirs while it is carried, or that it was taken
 * back, with when; null with none, or once the hour since the tap is over.
 */
export function sharedCallOf(own: OwnCall | undefined, now: Date): SharedCall | null {
  if (!own || !isCallCarried(own, now)) return null
  if (own.backAt !== undefined) return [own.id, TAKEN_BACK, secondsOf(own.backAt)]
  return [own.id, SENT_KIND[own.kind], secondsOf(own.at)]
}

/**
 * The location a paused person sent with their call, while the call is carried: their phone puts
 * it, and never a newer one, until the first sync after the hour. Null with none.
 */
export function heldSpot(own: OwnCall | undefined, now: Date): Location | null {
  return own?.spot !== undefined && isCallCarried(own, now) ? own.spot : null
}

/**
 * The call a member's location message carries, as this phone reads it: null with none, one of a
 * kind this build does not know, or one dated after the message was sent (beyond a clock's error)
 * or longer before it than a call is carried.
 */
export function callOf(message: Pick<LocationMessage, 'sentAt' | 'body'>): MemberCall | null {
  const call = message.body.call
  if (!call) return null
  const [id, code, seconds] = call
  const kind = HEARD_KIND[code]
  const at = seconds * MS_PER_SECOND
  const sentAt = Date.parse(message.sentAt)
  if (!kind || at > sentAt + MAX_CLOCK_SKEW_MS || at < sentAt - CALL_CARRY_MS) return null
  return { id, kind, at: new Date(at).toISOString() }
}

/** Whether a call's time is one to tell of or keep: within a day, and not ahead of the clock. */
function isCurrent(at: string, now: Date): boolean {
  const time = Date.parse(at)
  return time >= now.getTime() - SEEN_RETENTION_MS && time <= now.getTime() + MAX_CLOCK_SKEW_MS
}

/** Whether a call read for the first time is told: a take-back only after the call it takes back. */
function isTold(call: SeenCall, before: SeenCall | undefined): boolean {
  if (call.kind !== 'back') return true
  return before?.id === call.id && before.kind === 'help'
}

/**
 * Whether a call read is newer than the one kept of its sender. A take-back of that very call is,
 * whatever its time, as the sender's clock may have gone back in between; and the call it took back,
 * served again, never is.
 */
function isNews(heard: MemberCall, kept: SeenCall | undefined): boolean {
  if (!kept) return true
  if (heard.id === kept.id) return heard.kind === 'back' && kept.kind !== 'back'
  return Date.parse(heard.at) > Date.parse(kept.at)
}

/**
 * A call as it is kept: a take-back dated before the call it takes back keeps that call's time, so
 * that the time kept of a sender never goes back, and no older call served again passes for news.
 */
function keptOf(call: SeenCall, before: SeenCall | undefined): SeenCall {
  const isEarlier = before !== undefined && Date.parse(before.at) > Date.parse(call.at)
  return isEarlier ? { ...call, at: before.at } : call
}

export interface CallsNotice {
  /** The state to remember for next time. */
  readonly state: AlertState
  /** The calls to tell this person of now. */
  readonly told: readonly SeenCall[]
}

/**
 * Works out, from the group as this device just saw it, the calls to tell its person of: one each
 * time a member it may see sends "I'm OK" or "I need help", and when a call for help it read is
 * taken back. It keeps the latest call read from each, for a day: only news counts (`isNews`), so a
 * relay serving an old box again tells of nothing. What it kept of someone it may no longer see,
 * or who left, is dropped. A box that is gone tells of nothing: a pause stays private.
 */
export function noticeCalls(
  state: AlertState,
  members: readonly GroupMember[],
  now: Date,
): CallsNotice {
  const before = (state.calls?.seen ?? []).filter((kept) => isCurrent(kept.at, now))
  const seen: SeenCall[] = []
  const told: SeenCall[] = []
  for (const member of members) {
    if (!maySee(members, member)) continue
    const kept = before.find((record) => record.from === member.id)
    const heard = member.call && isCurrent(member.call.at, now) ? member.call : undefined
    if (heard && isNews(heard, kept)) {
      const call = { ...heard, from: member.id }
      seen.push(keptOf(call, kept))
      if (isTold(call, kept)) told.push(call)
    } else if (kept) seen.push(kept)
  }
  return { state: withSeen(state, seen), told }
}

/** The state with `seen` as the calls kept, and nothing for calls where nothing is left. */
function withSeen(state: AlertState, seen: readonly SeenCall[]): AlertState {
  const { seen: _seen, ...choices }: CallsState = state.calls ?? {}
  const calls: CallsState = { ...choices, ...(seen.length > 0 ? { seen: [...seen] } : {}) }
  const { calls: _calls, ...rest } = state
  return { ...rest, ...(Object.keys(calls).length > 0 ? { calls } : {}) }
}

/** Not by its time, which may be kept later than it was told (`keptOf`). */
const isSameCall = (a: SeenCall, b: SeenCall) =>
  a.from === b.from && a.id === b.id && a.kind === b.kind

/**
 * The state with each call in `untold`, which could not be shown, put back to what was kept of its
 * sender `before` it was read, so that the next sync tells it again: a call for help is not lost to
 * a notification that failed. Only where what is kept is still that very call: one read since
 * stands.
 */
export function forgetUntold(
  state: AlertState,
  untold: readonly SeenCall[],
  before: readonly SeenCall[],
): AlertState {
  const seen = (state.calls?.seen ?? []).flatMap((kept) =>
    untold.some((call) => isSameCall(call, kept))
      ? before.filter((earlier) => earlier.from === kept.from)
      : [kept],
  )
  return withSeen(state, seen)
}

/**
 * Whether calls may wake this phone: its person let them, and there is someone in the group it may
 * see, whose call could come.
 */
export function callsMayWake(state: AlertState, members: readonly GroupMember[]): boolean {
  return state.calls?.wake === true && members.some((member) => maySee(members, member))
}
