import {
  MAX_CLOCK_SKEW_MS,
  PLACE_EXIT_MARGIN_METERS,
  VISIT_CONFIRM_MS,
  VISIT_GAP_MS,
  VISIT_RETENTION_DAYS,
} from '../constants'
import type { Location } from '../schemas/location.schema'
import type { Spot, Stay, StayCandidate, Stop } from '../schemas/stop.schema'
import type { VisitState } from '../schemas/visit.schema'
import {
  MAX_KEPT_STOPS,
  STOP_FIX_ACCURACY_METERS,
  STOP_MERGE_MS,
  STOP_MIN_MS,
  STOP_RADIUS_METERS,
} from '../where-been.constants'
import { distanceMeters } from './place-presence'
import type { PlaceArea } from './place-presence'

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * The locations among `fixes` that are news: recorded after `lastFixAt`, the last this phone
 * used, and not in the future, oldest first, each later than the one before. The same as
 * `noteVisits` goes by, so stops, the route and visits are all worked out from the same ones.
 */
export function newFixes(
  fixes: readonly Location[],
  lastFixAt: string | undefined,
  now: Date,
): Location[] {
  let after = lastFixAt === undefined ? -Infinity : Date.parse(lastFixAt)
  const latest = now.getTime() + MAX_CLOCK_SKEW_MS
  return [...fixes]
    .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))
    .filter((fix) => {
      const at = Date.parse(fix.recordedAt)
      if (at <= after || at > latest) return false
      after = at
      return true
    })
}

/** Whether a spot is in one of the group's places, or just past its edge: a visit, not a stop. */
export function isInPlace(spot: Spot, places: readonly PlaceArea[]): boolean {
  return places.some(
    (place) => distanceMeters(spot, place.center) <= place.radiusMeters + PLACE_EXIT_MARGIN_METERS,
  )
}

const spotOf = (fix: Location): Spot => ({
  latitude: fix.coordinates.latitude,
  longitude: fix.coordinates.longitude,
})

/** A stay begun at `fix`; got there by then, where nothing was seen just before (`VISIT_GAP_MS`). */
function begin(fix: Location, previousAt: number | undefined): StayCandidate {
  const unseen = previousAt === undefined || Date.parse(fix.recordedAt) - previousAt > VISIT_GAP_MS
  return {
    center: spotOf(fix),
    since: fix.recordedAt,
    ...(unseen ? { startApprox: 'by' as const } : {}),
    lastAt: fix.recordedAt,
    count: 1,
  }
}

/** A stay with `fix` in it: its middle moved by the fix's share, and seen there until then. */
function absorb({ center, since, startApprox, count, name }: StayCandidate, fix: Location): Stay {
  const total = count + 1
  const latitude = center.latitude + (fix.coordinates.latitude - center.latitude) / total
  const longitude = center.longitude + (fix.coordinates.longitude - center.longitude) / total
  return {
    center: { latitude, longitude },
    since,
    ...(startApprox ? { startApprox } : {}),
    lastAt: fix.recordedAt,
    count: total,
    ...(name ? { name } : {}),
  }
}

const lasted = (start: string, end: string) => Date.parse(end) - Date.parse(start)

/** Whether a stay that began near the end of `last` carries that stop on (`STOP_MERGE_MS`). */
function carriesOn(last: Stop, stay: StayCandidate): boolean {
  return (
    lasted(last.end, stay.since) <= STOP_MERGE_MS &&
    distanceMeters(last.at, stay.center) <= STOP_RADIUS_METERS
  )
}

/** The stop a stay makes, until the last time it was seen there. */
function stopOf(stay: StayCandidate, leftAfter: boolean): Stop {
  return {
    at: stay.center,
    start: stay.since,
    end: stay.lastAt,
    ...(stay.startApprox ? { startApprox: stay.startApprox } : {}),
    ...(leftAfter ? { endApprox: 'after' as const } : {}),
    ...(stay.name ? { name: stay.name } : {}),
  }
}

/** `last` carried on to the end of `stay`. */
function extended(last: Stop, stay: StayCandidate, leftAfter: boolean): Stop {
  const { endApprox: _endApprox, open: _open, ...rest } = last
  return { ...rest, end: stay.lastAt, ...(leftAfter ? { endApprox: 'after' as const } : {}) }
}

/**
 * The stops once `stay` has ended: carrying the last one on, where it began soon after and near
 * it; a stop of its own, where it lasted `STOP_MIN_MS` outside the group's places; or as they
 * were. `leftAfter`: it ended in a silence, after it was last seen.
 */
function withStayEnded(
  stops: readonly Stop[],
  stay: StayCandidate,
  leftAfter: boolean,
  places: readonly PlaceArea[],
): Stop[] {
  const last = stops.at(-1)
  if (last && carriesOn(last, stay)) return [...stops.slice(0, -1), extended(last, stay, leftAfter)]
  if (lasted(stay.since, stay.lastAt) < STOP_MIN_MS || isInPlace(stay.center, places)) {
    return [...stops]
  }
  return [...stops, stopOf(stay, leftAfter)].slice(-MAX_KEPT_STOPS)
}

/**
 * One location's say about where this phone is staying. Within `STOP_RADIUS_METERS` of the stay's
 * middle it is part of the stay. Clearly beyond it, past the radius by the margin or the fix's own
 * uncertainty, it begins time away; once away has held for `VISIT_CONFIRM_MS` the stay has ended,
 * at the last time it was seen there, and the locations away make the next. In between it says
 * nothing. One too unsure to judge by is never handed here (`noteStops`).
 */
function noteStopFix(
  state: VisitState,
  fix: Location,
  previousAt: number | undefined,
  places: readonly PlaceArea[],
): VisitState {
  const accuracy = fix.coordinates.accuracy ?? 0
  const { stay } = state
  if (!stay) return { ...state, stay: begin(fix, previousAt) }
  const distance = distanceMeters(fix.coordinates, stay.center)
  if (distance <= STOP_RADIUS_METERS) return { ...state, stay: absorb(stay, fix) }
  if (distance <= STOP_RADIUS_METERS + Math.max(PLACE_EXIT_MARGIN_METERS, accuracy)) return state

  const { away } = stay
  const near = away && distanceMeters(fix.coordinates, away.next.center) <= STOP_RADIUS_METERS
  const next = away && near ? absorb(away.next, fix) : begin(fix, previousAt)
  const since = away?.since ?? fix.recordedAt
  if (lasted(since, fix.recordedAt) < VISIT_CONFIRM_MS) {
    return { ...state, stay: { ...stay, away: { since, next } } }
  }
  const leftAfter = lasted(stay.lastAt, since) > VISIT_GAP_MS
  return { ...state, stay: next, stops: withStayEnded(state.stops ?? [], stay, leftAfter, places) }
}

/**
 * Notes where this phone stayed from `fixes`, the new locations (`newFixes`), oldest first, and
 * forgets stops that ended longer ago than `VISIT_RETENTION_DAYS`. `previousAt` is when the one
 * before them was recorded, so that a stay first seen after a silence is known to be dated by;
 * where it is kept, the silence is measured from the last location sure enough to count
 * (`stopFixAt`), since the first after one is often too coarse to.
 * `places` are the group's places, as this phone last knew them: a stay in one is a visit, not a
 * stop. The first location ever noted sets `stopsFrom`.
 */
export function noteStops(
  state: VisitState,
  fixes: readonly Location[],
  previousAt: string | undefined,
  places: readonly PlaceArea[],
  now: Date,
): VisitState {
  const since = now.getTime() - VISIT_RETENTION_DAYS * MS_PER_DAY
  const stops = state.stops?.filter((stop) => Date.parse(stop.end) >= since)
  const [first] = fixes
  const from = state.stopsFrom ?? first?.recordedAt
  let fixAt = state.stopFixAt
  const seen = fixAt ?? previousAt
  let before = seen === undefined ? undefined : Date.parse(seen)
  let noted: VisitState = {
    ...state,
    ...(from ? { stopsFrom: from } : {}),
    ...(stops ? { stops } : {}),
  }
  for (const fix of fixes) {
    // One too unsure to judge a stay by says nothing, and ends no silence.
    if ((fix.coordinates.accuracy ?? 0) > STOP_FIX_ACCURACY_METERS) continue
    noted = noteStopFix(noted, fix, before, places)
    before = Date.parse(fix.recordedAt)
    fixAt = fix.recordedAt
  }
  return fixAt === undefined ? noted : { ...noted, stopFixAt: fixAt }
}

/**
 * The stay ended where it stands, as when sharing is paused: a stop if it was one, left after the
 * last time it was seen there, and nothing noted from then on until sharing resumes.
 */
export function endStay(state: VisitState, places: readonly PlaceArea[]): VisitState {
  const { stay, ...rest } = state
  if (!stay) return state
  return { ...rest, stops: withStayEnded(state.stops ?? [], stay, true, places) }
}

/**
 * This phone's stops as they stand, oldest first: those that ended, and the stay under way where
 * it is one already, open (`Stop.open`), or carries the last one on. None in one of the group's
 * places as they are now.
 */
export function stopsNow(state: VisitState, places: readonly PlaceArea[]): Stop[] {
  const stops = state.stops ?? []
  const { stay } = state
  const last = stops.at(-1)
  let all: Stop[] = [...stops]
  if (stay && last && carriesOn(last, stay)) {
    all = [...stops.slice(0, -1), { ...extended(last, stay, false), open: true }]
  } else if (stay && lasted(stay.since, stay.lastAt) >= STOP_MIN_MS) {
    all = [...stops, { ...stopOf(stay, false), open: true }]
  }
  return all.filter((stop) => !isInPlace(stop.at, places))
}

/**
 * This phone's stops with the one that began at `start` called `name`: an ended one, or the stay
 * under way, which keeps the name when it becomes one. Where none began then, as they are.
 */
export function withStopName(state: VisitState, start: string, name: string): VisitState {
  const stops = state.stops ?? []
  if (stops.some((stop) => stop.start === start)) {
    return { ...state, stops: stops.map((s) => (s.start === start ? { ...s, name } : s)) }
  }
  const { stay } = state
  return stay?.since === start ? { ...state, stay: { ...stay, name } } : state
}
