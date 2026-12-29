import { MAX_CLOCK_SKEW_MS, VISIT_RETENTION_DAYS, VISIT_SHARE_HOURS } from '../constants'
import type { SharedStop, SharedStopName, Stop, StopName } from '../schemas/stop.schema'
import { STOP_FLAG } from '../schemas/stop.schema'
import type { SeenMember, SeenVisits } from '../schemas/visit.schema'
import {
  MAX_SEEN_STOPS,
  MAX_SHARED_STOPS,
  MAX_STOP_MINUTES,
  STOP_RADIUS_METERS,
} from '../where-been.constants'
import { distanceMeters } from './place-presence'
import type { PlaceArea } from './place-presence'
import { renamed, toldStopName } from './stop-names'
import { isInPlace } from './stops'
import type { HeardVisits } from './visit-sharing'

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE
const MS_PER_DAY = 24 * MS_PER_HOUR
const E4 = 10_000

/** The later of two times, either of which may be missing. */
export function laterOf(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Date.parse(a) >= Date.parse(b) ? a : b
}

/**
 * A stop as a location message tells it (`sharedStopSchema`). One longer than `MAX_STOP_MINUTES`
 * is told as that long, ending when it did, and got to by its start.
 */
export function toSharedStop(stop: Stop): SharedStop {
  const end = Math.floor(Date.parse(stop.end) / MS_PER_MINUTE)
  const start = Math.floor(Date.parse(stop.start) / MS_PER_MINUTE)
  const cut = end - start > MAX_STOP_MINUTES
  const flags =
    (stop.startApprox || cut ? STOP_FLAG.startBy : 0) |
    (stop.endApprox ? STOP_FLAG.endAfter : 0) |
    (stop.open ? STOP_FLAG.open : 0)
  const minutes = Math.min(end - start, MAX_STOP_MINUTES)
  const at = stop.at
  return [
    Math.round(at.latitude * E4),
    Math.round(at.longitude * E4),
    end - minutes,
    minutes,
    flags,
  ]
}

/** A stop as a phone keeps what a location message told of it. */
export function fromSharedStop([latE4, lngE4, minute, minutes, flags]: SharedStop): Stop {
  const start = minute * MS_PER_MINUTE
  return {
    at: { latitude: latE4 / E4, longitude: lngE4 / E4 },
    start: new Date(start).toISOString(),
    end: new Date(start + minutes * MS_PER_MINUTE).toISOString(),
    ...(flags & STOP_FLAG.startBy ? { startApprox: 'by' as const } : {}),
    ...(flags & STOP_FLAG.endAfter ? { endApprox: 'after' as const } : {}),
    ...(flags & STOP_FLAG.open ? { open: true as const } : {}),
  }
}

/**
 * The stops a member's location message tells (`stopsNow`): those still under way or ended in the
 * last `VISIT_SHARE_HOURS`, the newest `MAX_SHARED_STOPS`. `sharedFrom` is the latest of when they
 * last turned sharing back on and when their phone began to note stops: one that began before
 * then is not told, nor any part of it.
 */
export function stopsToTell(
  stops: readonly Stop[],
  sharedFrom: string | undefined,
  now: Date,
): Stop[] {
  const since = now.getTime() - VISIT_SHARE_HOURS * MS_PER_HOUR
  const from = sharedFrom === undefined ? -Infinity : Date.parse(sharedFrom)
  return stops
    .filter((stop) => Date.parse(stop.end) >= since && Date.parse(stop.start) >= from)
    .slice(-MAX_SHARED_STOPS)
}

/** Stops still kept: none ended longer ago than visits are kept, nor in one of the places. */
function kept(stops: readonly Stop[], places: readonly PlaceArea[] | null, now: Date): Stop[] {
  const earliest = now.getTime() - VISIT_RETENTION_DAYS * MS_PER_DAY
  return stops.filter(
    (stop) => Date.parse(stop.end) >= earliest && !(places && isInPlace(stop.at, places)),
  )
}

/**
 * Whether two tellings of a stop are of the same spot: within what one stay may wander. The
 * middle of a stay still under way moves a little with each location, so it is never asked to be
 * the very same point.
 */
const sameSpot = (a: Stop, b: Stop) => distanceMeters(a.at, b.at) <= STOP_RADIUS_METERS

/** When a stop was. */
type StopTimes = Pick<Stop, 'start' | 'end'>

/**
 * Whether a stop held and one now told are the same stop: they began at the same time, or their
 * times overlap, which two stops of one person cannot. A stay longer than a shared stop may say
 * is told cut to its last `MAX_STOP_MINUTES`, so its start moves on with every message.
 */
export function isSameStop(held: StopTimes, told: StopTimes): boolean {
  if (held.start === told.start) return true
  return (
    Date.parse(held.start) < Date.parse(told.end) && Date.parse(told.start) < Date.parse(held.end)
  )
}

/** What one message told of stops: which, and what their person calls those they named. */
interface ToldStops {
  readonly stops: readonly SharedStop[]
  readonly names: readonly SharedStopName[] | undefined
}

/**
 * What this phone holds of one member's stops once it has taken their message: each told stop in
 * place of the one held that is the same stop (`isSameStop`), as a stop still under way grows,
 * beside those it already held, so that a week is built up from the days each message tells. One
 * that begins in the future is dropped.
 */
function withTold(held: readonly Stop[], told: ToldStops, now: Date): Stop[] {
  const latest = now.getTime() + MAX_CLOCK_SKEW_MS
  // A name picked on this phone for the spot stays with it, while it is the same stop there; so
  // does what its person calls it, where this message had no room to say it again.
  const named = (stop: Stop, index: number) => {
    const before = held.find((h) => isSameStop(h, stop) && sameSpot(h, stop))
    const theirs = toldStopName(told.names, index) ?? before?.told
    return {
      ...stop,
      ...(before?.name ? { name: before.name } : {}),
      ...(before?.named ? { named: before.named } : {}),
      ...(theirs ? { told: theirs } : {}),
    }
  }
  // Checked as the number told, before it is made a date: a time no date can hold would throw.
  const stops = told.stops.flatMap((shared, index) =>
    shared[2] * MS_PER_MINUTE <= latest ? [named(fromSharedStop(shared), index)] : [],
  )
  const others = held.filter((stop) => !stops.some((known) => isSameStop(stop, known)))
  return [...others, ...stops]
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(-MAX_SEEN_STOPS)
}

/** A member as kept, with `stops` and no others. */
function withStops(member: SeenMember, stops: readonly Stop[]): SeenMember {
  const { stops: _before, ...rest } = member
  return stops.length > 0 ? { ...rest, stops: [...stops] } : rest
}

/**
 * Brings what this phone holds of other members' stops up to date after a sync, beside their
 * visits (`keepSeenVisits`, which made `after` from `before`). Stops ride with visits: a message
 * that `keepSeenVisits` took, its sender's visits newer than the last read, tells their stops
 * too, and one that leaves visits out, or stops, means they keep them to themselves now, and the
 * stops held are forgotten. A member `after` no longer holds is gone with their stops. Stops in
 * one of the group's places as they now are, or that ended longer ago than visits are kept, are
 * dropped; `places` is null where this phone has none, and then none is dropped for that.
 */
export function keepSeenStops(
  before: SeenVisits,
  after: SeenVisits,
  heard: readonly HeardVisits[],
  places: readonly PlaceArea[] | null,
  now: Date,
): SeenVisits {
  const members = after.members.map((member) => {
    const previous = before.members.find((m) => m.memberId === member.memberId)
    const held = previous?.stops ?? []
    const message = heard.find((h) => h.from === member.memberId)
    const taken = message !== undefined && previous?.heardAt !== member.heardAt
    const told =
      taken && message.visits !== undefined
        ? { stops: message.stops ?? [], names: message.stopNames }
        : null
    const stops = taken ? (told === null ? [] : withTold(held, told, now)) : held
    return withStops(member, kept(stops, places, now))
  })
  return { ...after, members }
}

/** What this phone holds of others' stops, with `memberId`'s that began at `start` called `given`. */
export function withSeenStopName(
  state: SeenVisits,
  memberId: string,
  start: string,
  given: StopName,
): SeenVisits {
  const members = state.members.map((member) =>
    member.memberId === memberId
      ? withStops(
          member,
          (member.stops ?? []).map((s) => (s.start === start ? renamed(s, given) : s)),
        )
      : member,
  )
  return { ...state, members }
}
