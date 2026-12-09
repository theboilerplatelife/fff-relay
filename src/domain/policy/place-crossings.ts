import { MAX_GEOFENCES, VISIT_CONFIRM_MS, WATCH_SETTLE_MS } from '../constants'
import type {
  PlaceCrossing,
  PlaceVisit,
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

/** The later of two times, either of which may be missing. */
function latest(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Date.parse(a) >= Date.parse(b) ? a : b
}

/** One place after a crossing: as it now stands, the visits that made, and whether it moved. */
interface PlaceCrossed {
  readonly track: VisitTrack
  readonly visits: readonly PlaceVisit[]
  readonly moved: boolean
}

const unmoved = (track: VisitTrack): PlaceCrossed => ({ track, visits: [], moved: false })

/**
 * One place after a crossing the phone saw happen at `at`, which it knows as of `seenAt`.
 *
 * A departure is a visit at once. An arrival is a change under way, dated by the crossing, that
 * counts once it has held for `VISIT_CONFIRM_MS`, as one a location shows: the locations that
 * follow confirm it (`noteVisits`), or the phone telling it again. The phone's watch tells only
 * that the edge was crossed, so passing by, or near it (Android widens the circle by the
 * location's uncertainty), tells in and then out: a departure told before the arrival held
 * forgets it, and neither is a visit. One told after it held, with no location since to confirm
 * it, as from an iPhone whose app only the crossings wake, ends a stay: the arrival, at its own
 * time, and the departure are both visits.
 */
function sawCrossing(track: VisitTrack, inside: boolean, at: string, seenAt: string): PlaceCrossed {
  const { pending, ...settled } = track
  const seen = { ...settled, inside, seenAt }
  if (track.inside === undefined) return unmoved(seen)
  if (track.inside !== inside) {
    if (!inside) return { track: seen, visits: [visitTo(track, false, { at })], moved: true }
    const arriving = { ...settled, seenAt, pending: { inside, since: at } }
    return { track: arriving, visits: [], moved: pending?.inside !== inside }
  }
  // Back where things stood: whatever was under way is over.
  if (inside || pending?.inside !== true) return unmoved(seen)
  if (Date.parse(at) - Date.parse(pending.since) < VISIT_CONFIRM_MS) {
    return { track: seen, visits: [], moved: true }
  }
  const arrived = visitTo(track, true, pending.dated ?? { at: pending.since })
  return { track: seen, visits: [arrived, visitTo(track, false, { at })], moved: true }
}

/**
 * One place after the phone crossed its edge at `at`, having last begun to watch it at `from`.
 *
 * Where it was watching since before it last knew where it stood in the place, and has watched for
 * longer than `WATCH_SETTLE_MS`, it saw the change happen (`sawCrossing`), dated by the first sign
 * of it: a location that showed it before, or the crossing.
 *
 * Otherwise, as each time the app starts on Android or after the phone restarted, it is telling
 * where things stand as of when it began, not when they changed, and its word can be the phone
 * settling, in one moment and out the next. Where that agrees with what was known, the phone knows
 * where it stands from when it began. A change it tells is one under way that must hold, as one a
 * location shows (`noteVisits`), dated as `gapDating` says, and telling the opposite after it
 * forgets it: neither is a visit, nor tells the phone any more than it knew.
 *
 * The first answer about a place is where things stand, not a visit, and a crossing told before a
 * location recorded later, which showed otherwise, is old news.
 */
function cross(
  track: VisitTrack,
  inside: boolean,
  at: string,
  from: string | undefined,
  lastFixAt: string | undefined,
): PlaceCrossed {
  const { pending, ...settled } = track
  const later =
    track.seenAt !== undefined && Date.parse(track.seenAt) > Date.parse(at) ? track.seenAt : null
  // What the last location showed: the change under way, if one is, else where things stand.
  if (later && (pending?.inside ?? track.inside) !== inside) return unmoved(track)
  const before = track.seenAt ?? lastFixAt
  const sawIt =
    from !== undefined &&
    before !== undefined &&
    Date.parse(from) <= Date.parse(before) &&
    Date.parse(at) - Date.parse(from) >= WATCH_SETTLE_MS
  const changes = track.inside !== undefined && track.inside !== inside
  const seen = { ...settled, inside, seenAt: later ?? at }
  if (changes && pending?.inside === inside && Date.parse(pending.since) <= Date.parse(at)) {
    // Told again the same way: a departure once the phone saw it, else a visit once it has held as
    // long as a location's change must. Sooner, as when the places are registered again moments
    // later, it is the same change still under way, kept as first told.
    const held = Date.parse(at) - Date.parse(pending.since) >= VISIT_CONFIRM_MS
    if (!held && (inside || !sawIt)) return unmoved(track)
    const visit = visitTo(track, inside, pending.dated ?? { at: pending.since })
    return { track: seen, visits: [visit], moved: true }
  }
  if (sawIt) return sawCrossing(track, inside, at, later ?? at)
  if (!changes) {
    if (pending !== undefined && pending.inside !== inside) return unmoved(settled)
    const known = from !== undefined && Date.parse(from) > Date.parse(at) ? from : at
    return unmoved({ ...seen, seenAt: later ?? known })
  }
  const dated = gapDating(track, inside, at, lastFixAt)
  const started = { inside, since: at, ...(dated ? { dated } : {}) }
  return unmoved({ ...settled, pending: started })
}

/** The state after a crossing, what it made of it, and whether this person moved. */
export interface Crossed {
  readonly state: VisitState
  /** The visits it made, oldest first: none, one, or an arrival that held and the departure after it. */
  readonly visits: readonly PlaceVisit[]
  /**
   * Whether it changed where the phone stands in the place, or is on its way to: a visit made, an
   * arrival under way begun, or one that ended before it held.
   */
  readonly moved: boolean
}

/**
 * Notes the phone crossing the edge of one of the group's places, as it tells it at `now`, and the
 * place's state made to agree, so the locations that follow add no second visit: a departure the
 * phone saw is a visit at once, and an arrival once it has held for `VISIT_CONFIRM_MS`, with the
 * time of the crossing (`sawCrossing`). It is dated when the phone saw it, where it says (Android,
 * whose app can run only later, as when the phone held it back), and never later than `now`; else
 * when it is told. The phone tells where it stands in every place each time it begins to watch
 * them: where that agrees with what was known, it makes no visit, and where it does not, the
 * change must hold (`cross`). A crossing of a place this phone no longer follows, or follows as
 * since moved or resized, changes nothing.
 */
export function noteCrossing(state: VisitState, crossing: PlaceCrossing, now: Date): Crossed {
  const told = now.toISOString()
  const at =
    crossing.crossedAt !== undefined && Date.parse(crossing.crossedAt) < now.getTime()
      ? crossing.crossedAt
      : told
  const crossed = state.places.map((track) =>
    isWatchedAs(crossing.place, track)
      ? cross(
          track,
          crossing.inside,
          at,
          latest(track.watchedFrom, crossing.watchedSince),
          state.lastFixAt,
        )
      : unmoved(track),
  )
  // Place ids are unique, so one place at most was crossed.
  const visits = crossed.flatMap((each) => each.visits)
  const places = crossed.map(({ track }) => track)
  return {
    state: {
      ...state,
      places,
      visits: visits.length > 0 ? withVisits(state.visits, visits) : state.visits,
    },
    visits,
    moved: crossed.some((each) => each.moved),
  }
}
