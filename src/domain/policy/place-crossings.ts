import { MAX_GEOFENCES } from '../constants'
import type {
  PlaceCrossing,
  PlaceVisit,
  VisitDating,
  VisitState,
  VisitTrack,
  WatchedPlace,
} from '../schemas/visit.schema'
import { distanceMeters } from './place-presence'
import { gapDating, visitTo, withVisits } from './place-visits'

/**
 * How far a watched place's middle or edge may be from the place's own and still be it: the phone
 * hands back its own copy of the numbers it was given, which need not match to the last digit.
 */
const SAME_PLACE_METERS = 1

/** Whether `place`, as the phone watches it, is the place `track` follows, as it now is. */
export function isWatchedAs(place: WatchedPlace, track: VisitTrack): boolean {
  return (
    place.id === track.id &&
    distanceMeters(place.center, track.center) <= SAME_PLACE_METERS &&
    Math.abs(place.radiusMeters - track.radiusMeters) <= SAME_PLACE_METERS
  )
}

/**
 * The places whose edges the phone should watch for this person: each of the group's places it
 * follows, and none while sharing is paused, when nothing is noted.
 */
export function placesToWatch(state: VisitState, paused: boolean): WatchedPlace[] {
  if (paused) return []
  return state.places.slice(0, MAX_GEOFENCES).map(({ id, center, radiusMeters }) => ({
    id,
    center: { latitude: center.latitude, longitude: center.longitude },
    radiusMeters,
  }))
}

const sameWatched = (a: WatchedPlace, b: WatchedPlace) =>
  a.id === b.id &&
  a.radiusMeters === b.radiusMeters &&
  a.center.latitude === b.center.latitude &&
  a.center.longitude === b.center.longitude

/** Whether the phone watching `watching` already watches `wanted`, every place alike. */
export function watchesAll(
  watching: readonly WatchedPlace[],
  wanted: readonly WatchedPlace[],
): boolean {
  return (
    watching.length === wanted.length &&
    wanted.every((place) => watching.some((held) => sameWatched(held, place)))
  )
}

/**
 * The state once the phone, which watched `before`, watches `after` from `at`: a place it watched
 * all along keeps the time it began, one it has just begun to watch has `at`, and one it does not
 * watch has none.
 */
export function withWatched(
  state: VisitState,
  before: readonly WatchedPlace[],
  after: readonly WatchedPlace[],
  at: string,
): VisitState {
  const places = state.places.map((track) => {
    const { watchedFrom, ...rest } = track
    if (!after.some((place) => isWatchedAs(place, track))) return rest
    const allAlong = watchedFrom !== undefined && before.some((place) => isWatchedAs(place, track))
    return { ...rest, watchedFrom: allAlong ? watchedFrom : at }
  })
  return { ...state, places }
}

/**
 * Whether the phone was watching this place's edge since before it last knew where it stood in
 * it: a crossing it tells of is then one it saw happen, and tells of at once.
 */
function watchedThrough(track: VisitTrack, lastFixAt: string | undefined): boolean {
  const before = track.seenAt ?? lastFixAt
  return (
    track.watchedFrom !== undefined &&
    before !== undefined &&
    Date.parse(track.watchedFrom) <= Date.parse(before)
  )
}

/**
 * One place after the phone crossed its edge at `at`. A change is a visit at once, no wait for it
 * to hold: the phone's own watch already does that. It is dated by the first sign of it: a
 * location that showed it before, or the crossing. Where the phone had only just begun to watch,
 * after a silence, it is telling where it stands now, not when that changed, and the visit is
 * dated as `gapDating` says. The first answer about a place is where things stand, not a visit,
 * and a crossing told before a location recorded later, which showed otherwise, is old news.
 */
function cross(
  track: VisitTrack,
  inside: boolean,
  at: string,
  lastFixAt: string | undefined,
): { track: VisitTrack; visit: PlaceVisit | null } {
  const { pending, ...settled } = track
  const later =
    track.seenAt !== undefined && Date.parse(track.seenAt) > Date.parse(at) ? track.seenAt : null
  // What the last location showed: the change under way, if one is, else where things stand.
  if (later && (pending?.inside ?? track.inside) !== inside) return { track, visit: null }
  const seen = { ...settled, inside, seenAt: later ?? at }
  if (track.inside === undefined || track.inside === inside) return { track: seen, visit: null }
  const shown = pending?.inside === inside && Date.parse(pending.since) <= Date.parse(at)
  const dated: VisitDating = shown
    ? (pending.dated ?? { at: pending.since })
    : watchedThrough(track, lastFixAt)
      ? { at }
      : (gapDating(track, inside, at, lastFixAt) ?? { at })
  return { track: seen, visit: visitTo(track, inside, dated) }
}

/** The state after a crossing, and the visit it made, if any. */
export interface Crossed {
  readonly state: VisitState
  readonly visit: PlaceVisit | null
}

/**
 * Notes the phone crossing the edge of one of the group's places, as it tells it at `now`: an
 * arrival or departure, with no wait, and the place's state made to agree, so the locations that
 * follow add no second visit. The phone tells where it stands in every place each time it begins
 * to watch them, as on each launch: where that agrees with what was known, it makes no visit. A
 * crossing of a place this phone no longer follows, or follows as since moved or resized,
 * changes nothing.
 */
export function noteCrossing(state: VisitState, crossing: PlaceCrossing, now: Date): Crossed {
  const at = now.toISOString()
  const crossed = state.places.map((track) =>
    isWatchedAs(crossing.place, track)
      ? cross(track, crossing.inside, at, state.lastFixAt)
      : { track, visit: null },
  )
  // Place ids are unique, so one place at most was crossed.
  const visit = crossed.find((each) => each.visit !== null)?.visit ?? null
  const places = crossed.map(({ track }) => track)
  return {
    state: { ...state, places, visits: visit ? withVisits(state.visits, [visit]) : state.visits },
    visit,
  }
}
