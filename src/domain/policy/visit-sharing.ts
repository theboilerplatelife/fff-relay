import {
  MAX_CLOCK_SKEW_MS,
  MAX_SEEN_VISITS,
  MAX_SHARED_VISITS,
  RECENT_MOVE_MS,
  VISIT_RETENTION_DAYS,
  VISIT_SHARE_HOURS,
} from '../constants'
import type { MemberId } from '../schemas/crypto.schema'
import type { Geofence } from '../schemas/geofence.schema'
import type { SharedStop, SharedStopName } from '../schemas/stop.schema'
import type {
  PlaceVisit,
  SeenMember,
  SeenVisits,
  SharedVisit,
  VisitState,
} from '../schemas/visit.schema'
import { visitOrder } from './place-visits'

const MS_PER_HOUR = 60 * 60 * 1000
const MS_PER_DAY = 24 * MS_PER_HOUR
const MS_PER_SECOND = 1000

/** What a location message tells of visits: the visits, and which of them are not exactly dated. */
export interface ToldVisits {
  readonly visits: SharedVisit[]
  /**
   * The place in `visits` of each dated by a time it happened after (a departure) or by (an
   * arrival), not when (`PlaceVisit.approx`). The phone that reads it knows which from the kind.
   */
  readonly approx: number[]
  /** Their stops of the last day, where they are told (`stopsToTell`). */
  readonly stops?: SharedStop[]
  /** What they call those of `stops` they named (`stopNamesToShare`). */
  readonly stopNames?: SharedStopName[]
}

/**
 * What a member's location message tells of their visits: the last day's, oldest first, and only
 * the newest when the day held more than a message carries.
 *
 * `sharedFrom` is when the member last turned sharing back on, if they ever turned it off. Nothing
 * from before then is told, nor leaving a place they arrived at before then: that would say where
 * they had been while they kept it to themselves.
 */
export function visitsToShare(
  visits: readonly PlaceVisit[],
  sharedFrom: string | undefined,
  now: Date,
): ToldVisits {
  const since = now.getTime() - VISIT_SHARE_HOURS * MS_PER_HOUR
  const from = sharedFrom === undefined ? null : Date.parse(sharedFrom)
  const told = visits
    .filter((visit, index) => {
      const at = Date.parse(visit.at)
      if (at < since) return false
      if (from === null) return true
      if (at < from) return false
      if (visit.kind === 'arrived') return true
      const before = visits
        .slice(0, index)
        .reverse()
        .find((v) => v.placeId === visit.placeId)
      return !(before?.kind === 'arrived' && Date.parse(before.at) < from)
    })
    .slice(-MAX_SHARED_VISITS)
  return {
    visits: told.map(
      (visit): SharedVisit => [
        visit.placeId,
        visit.kind === 'arrived' ? 1 : 0,
        secondsOf(visit.at),
      ],
    ),
    approx: told.flatMap((visit, index) => (visit.approx ? [index] : [])),
  }
}

const secondsOf = (at: string) => Math.floor(Date.parse(at) / MS_PER_SECOND)

/**
 * What a location message says of its sender's last arrival or departure: which place, which of
 * the two, and when their phone first saw it. Null when there was none within `RECENT_MOVE_MS`.
 *
 * It is one answer, the latest, whoever sends it: a member who keeps their visits to themselves
 * tells it too. A departure says they were there until then, and nothing earlier is told. A
 * change still waiting out `VISIT_CONFIRM_MS` is told as it stands: the phone that reads this
 * judges the same location, holds an arrival as long before alerting it, and this is what dates
 * it (`judgeArrival`). The
 * first answer about a place is where things stand, not a move, and is not told. Nor is one the
 * phone did not see happen (`VisitApprox`): an alert about it is dated by the location that shows
 * it, as without this.
 */
export function latestMove(state: VisitState, now: Date): SharedVisit | null {
  const since = now.getTime() - RECENT_MOVE_MS
  const [latest] = state.places
    .flatMap((track): SharedVisit[] => {
      if (track.inside === undefined) return []
      const { pending } = track
      if (pending) {
        if (pending.dated?.approx) return []
        return [[track.id, pending.inside ? 1 : 0, secondsOf(pending.since)]]
      }
      const kind = track.inside ? 'arrived' : 'left'
      const last = [...state.visits].reverse().find((visit) => visit.placeId === track.id)
      if (last?.kind !== kind || last.approx) return []
      return [[track.id, track.inside ? 1 : 0, secondsOf(last.at)]]
    })
    .filter(([, , seconds]) => seconds * MS_PER_SECOND >= since)
    .sort((a, b) => b[2] - a[2])
  return latest ?? null
}

/** What one member's location message said of their visits. */
export interface HeardVisits {
  readonly from: MemberId
  readonly sentAt: string
  /** Undefined when the message left visits out: the member keeps them to themselves. */
  readonly visits: readonly SharedVisit[] | undefined
  /** The place in `visits` of each not exactly dated (`ToldVisits.approx`); none from older builds. */
  readonly approx?: readonly number[] | undefined
  /** Their stops of the last day (`stopsToTell`), told with visits; none from older builds. */
  readonly stops?: readonly SharedStop[] | undefined
  /** What they call those they named; none from older builds. */
  readonly stopNames?: readonly SharedStopName[] | undefined
}

const sameVisit = (a: PlaceVisit, b: PlaceVisit) =>
  a.placeId === b.placeId && a.kind === b.kind && a.at === b.at

/**
 * What this phone holds of one member, after their message. A message no newer than the last one
 * read is ignored, so a relay replaying an old one changes nothing. One that leaves visits out
 * means the member stopped sharing them, and what was held is forgotten. A visit is kept under
 * the name its place has now; one to a place this phone does not know, or dated in the future or
 * longer ago than visits are kept, is dropped.
 */
function afterHearing(
  held: SeenMember | undefined,
  message: HeardVisits,
  places: readonly Geofence[] | null,
  now: Date,
): SeenMember | undefined {
  const latest = now.getTime() + MAX_CLOCK_SKEW_MS
  const earliest = now.getTime() - VISIT_RETENTION_DAYS * MS_PER_DAY
  const sentAt = Date.parse(message.sentAt)
  if (sentAt > latest || (held && sentAt <= Date.parse(held.heardAt))) return held
  const heard = { memberId: message.from, heardAt: message.sentAt }
  if (message.visits === undefined) return { ...heard, visits: [] }
  // Without the list of places there are no names to keep the visits under: read it next time.
  if (places === null) return held

  const kept = [...(held?.visits ?? [])]
  for (const [index, [placeId, arrived, seconds]] of message.visits.entries()) {
    const at = seconds * MS_PER_SECOND
    const place = places.find((p) => p.id === placeId)
    if (!place || at > latest || at < earliest) continue
    const approx = message.approx?.includes(index) ? (arrived === 1 ? 'by' : 'after') : undefined
    const visit: PlaceVisit = {
      placeId,
      label: place.label,
      ...(place.icon ? { icon: place.icon } : {}),
      kind: arrived === 1 ? 'arrived' : 'left',
      at: new Date(at).toISOString(),
      ...(approx ? { approx } : {}),
    }
    if (!kept.some((known) => sameVisit(known, visit))) kept.push(visit)
  }
  kept.sort(visitOrder)
  return { ...heard, visits: kept.slice(-MAX_SEEN_VISITS) }
}

/**
 * Brings what this phone holds of other members' visits up to date after a sync.
 *
 * `visible` is who this phone may see now: anyone else's visits are deleted, as when the admin
 * changes who sees whom or a member leaves. `heard` is what each location message read in this
 * sync said, and `places` the group's list, or null when none has reached this phone. Visits
 * older than `VISIT_RETENTION_DAYS` are forgotten.
 */
export function keepSeenVisits(
  state: SeenVisits,
  heard: readonly HeardVisits[],
  visible: readonly MemberId[],
  places: readonly Geofence[] | null,
  now: Date,
): SeenVisits {
  const earliest = now.getTime() - VISIT_RETENTION_DAYS * MS_PER_DAY
  const members = visible.flatMap((memberId) => {
    const held = state.members.find((m) => m.memberId === memberId)
    const message = heard.find((h) => h.from === memberId)
    const next = message ? afterHearing(held, message, places, now) : held
    if (!next) return []
    return [{ ...next, visits: next.visits.filter((v) => Date.parse(v.at) >= earliest) }]
  })
  return { ...state, members }
}
