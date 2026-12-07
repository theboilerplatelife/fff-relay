import { LOCATION_RETENTION_HOURS, MAX_CLOCK_SKEW_MS, PLACE_EXIT_MARGIN_METERS } from '../constants'
import type { AlertState, MemberPresence, PlaceShape } from '../schemas/alerts.schema'
import type { Coordinates } from '../schemas/common.schema'
import type { Geofence, GeofenceEvent } from '../schemas/geofence.schema'
import type { Location } from '../schemas/location.schema'
import type { GroupMember } from '../schemas/member.schema'

const EARTH_RADIUS_METERS = 6_371_008.8
const RADIANS_PER_DEGREE = Math.PI / 180
const MS_PER_HOUR = 60 * 60 * 1000
const MS_PER_SECOND = 1000

/** The great-circle distance between two points, in metres. */
export function distanceMeters(a: Coordinates, b: Coordinates): number {
  const latitudeA = a.latitude * RADIANS_PER_DEGREE
  const latitudeB = b.latitude * RADIANS_PER_DEGREE
  const dLatitude = latitudeB - latitudeA
  const dLongitude = (b.longitude - a.longitude) * RADIANS_PER_DEGREE
  const h =
    Math.sin(dLatitude / 2) ** 2 +
    Math.cos(latitudeA) * Math.cos(latitudeB) * Math.sin(dLongitude / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Where a place is and how big: all that judging whether someone is in it needs. */
export type PlaceArea = Pick<Geofence, 'center' | 'radiusMeters'>

/**
 * Whether a position counts as inside a place. Someone already inside stays
 * inside until they are clearly past the edge, by a margin or by the fix's own
 * uncertainty, so a position that wobbles on the boundary raises one alert and
 * not a stream of them.
 */
export function isInside(position: Coordinates, place: PlaceArea, wasInside: boolean): boolean {
  const slack = wasInside ? Math.max(PLACE_EXIT_MARGIN_METERS, position.accuracy ?? 0) : 0
  return distanceMeters(position, place.center) <= place.radiusMeters + slack
}

/**
 * A fix whose uncertainty is wider than the place says nothing about it: the
 * estimated point can land inside a 50 m place while the person is 400 m away.
 */
export function canJudge(position: Coordinates, place: PlaceArea): boolean {
  return (position.accuracy ?? 0) <= place.radiusMeters
}

/** Older than the relay is meant to keep a location, and so than this device should trust one. */
function isExpired(recordedAt: string, now: Date): boolean {
  return Date.parse(recordedAt) < now.getTime() - LOCATION_RETENTION_HOURS * MS_PER_HOUR
}

/**
 * A location tells us something new if it is newer than the last one used.
 *
 * One stamped in the future is refused: once stored, every honest location
 * after it would look old, and that member's alerts would stop. One older than
 * the relay is meant to keep is refused too: an honest relay never serves it,
 * and a dishonest one could replay a member's old locations in order to make a
 * past arrival or departure look like today's.
 */
function isNews(location: Location, previous: MemberPresence | undefined, now: Date): boolean {
  const recordedAt = Date.parse(location.recordedAt)
  if (recordedAt > now.getTime() + MAX_CLOCK_SKEW_MS) return false
  if (isExpired(location.recordedAt, now)) return false
  return !previous || recordedAt > Date.parse(previous.recordedAt)
}

/** What was known about a member, minus any place that no longer exists. */
function carriedOver(previous: MemberPresence, placeIds: readonly string[]): MemberPresence {
  return {
    ...previous,
    known: previous.known.filter((id) => placeIds.includes(id)),
    inside: previous.inside.filter((id) => placeIds.includes(id)),
  }
}

const shapeOf = ({ id, center, radiusMeters }: Geofence): PlaceShape => ({
  id,
  center: { latitude: center.latitude, longitude: center.longitude },
  radiusMeters,
})

/**
 * The places the admin moved or resized since this device last judged anyone against them. A
 * place with no shape remembered, as before shapes were kept, is taken as unchanged.
 */
function reshaped(
  shapes: readonly PlaceShape[] | undefined,
  places: readonly Geofence[],
): string[] {
  return places
    .filter((place) => {
      const shape = shapes?.find((s) => s.id === place.id)
      return (
        shape !== undefined &&
        (shape.radiusMeters !== place.radiusMeters ||
          shape.center.latitude !== place.center.latitude ||
          shape.center.longitude !== place.center.longitude)
      )
    })
    .map((place) => place.id)
}

/** What was known about a member, as if the moved places had just been added. */
function forgetting(previous: MemberPresence, moved: readonly string[]): MemberPresence {
  return {
    ...previous,
    known: previous.known.filter((id) => !moved.includes(id)),
    inside: previous.inside.filter((id) => !moved.includes(id)),
  }
}

/**
 * When a member arrived at or left a place, for an alert about it. Their own phone saw it happen
 * and says when (`moves`); this phone sees only their latest location, which can be minutes
 * newer. What their phone says is taken only if it falls between the last location this phone
 * judged them by and the one that shows the change: anything else is about another time they
 * came or went, or is not true, and the alert is dated by that latest location, as before.
 *
 * `lastJudgedAt` is the last location that could be judged against any place. Where that one
 * was too vague for this place and precise enough for a larger one, a true time before it is
 * turned away too, and the alert is dated as before: later than it happened, never earlier.
 */
function whenMoved(
  member: GroupMember,
  placeId: string,
  nowInside: boolean,
  lastJudgedAt: string,
  seenAt: string,
): string {
  const earliest = Math.floor(Date.parse(lastJudgedAt) / MS_PER_SECOND)
  const latest = Date.parse(seenAt) / MS_PER_SECOND
  const said = (member.moves ?? [])
    .filter(([id, arrived]) => id === placeId && (arrived === 1) === nowInside)
    .map(([, , seconds]) => seconds)
    .filter((seconds) => seconds >= earliest && seconds <= latest)
  if (said.length === 0) return seenAt
  return new Date(Math.max(...said) * MS_PER_SECOND).toISOString()
}

export interface PresenceUpdate {
  /** The state to remember for next time. */
  readonly state: AlertState
  /** Arrivals and departures at places this person asked to be alerted about. */
  readonly events: readonly GeofenceEvent[]
}

/**
 * Compares each member's latest location with where they were last known to
 * be, and reports who arrived at or left a place.
 *
 * It only ever sees the locations this device was allowed to decrypt, so alerts
 * follow visibility without a separate check. The first answer about a member
 * at a place sets a baseline and raises nothing: otherwise turning alerts on,
 * or adding a place, would announce everyone who is already there. And while
 * this person watches no place that exists, nothing about anyone is kept.
 */
export function detectPlaceEvents(
  state: AlertState,
  members: readonly GroupMember[],
  places: readonly Geofence[],
  now: Date,
): PresenceUpdate {
  const placeIds = places.map((place) => place.id)
  // The list of places comes through the relay, which could serve an old one. So it decides
  // what can be alerted on right now, and never what this person has chosen to watch.
  const watched = state.places
  const wanted = watched.filter((id) => placeIds.includes(id))
  if (wanted.length === 0) {
    // Watching nothing, this device keeps nothing about anyone, nor about the places.
    const { shapes: _forgotten, ...rest } = state
    return { state: { ...rest, places: watched, presence: [] }, events: [] }
  }
  // A place the admin moved or resized is new to everyone: a member inside it now, who did not
  // move, would otherwise be announced as arriving.
  const moved = reshaped(state.shapes, places)

  const events: GeofenceEvent[] = []
  const presence: MemberPresence[] = []

  for (const member of members) {
    if (member.isSelf) continue
    // What was known about a member is kept no longer than a location is. Someone whose phone
    // was off for three days starts again from a baseline: comparing with where they were then
    // would announce, as if it had just happened, a departure from days ago.
    const remembered = state.presence.find((p) => p.memberId === member.id)
    const previous =
      remembered && !isExpired(remembered.recordedAt, now)
        ? forgetting(remembered, moved)
        : undefined
    const location = member.location
    if (!location || !isNews(location, previous, now)) {
      if (previous) presence.push(carriedOver(previous, placeIds))
      continue
    }

    const known: string[] = []
    const inside: string[] = []
    // The last location this member was judged by, before this one.
    const lastJudgedAt = previous?.judgedAt ?? previous?.recordedAt
    let isJudged = false
    for (const place of places) {
      const wasKnown = previous?.known.includes(place.id) ?? false
      const wasInside = previous?.inside.includes(place.id) ?? false
      if (!canJudge(location.coordinates, place)) {
        if (wasKnown) known.push(place.id)
        if (wasInside) inside.push(place.id)
        continue
      }

      isJudged = true
      const nowInside = isInside(location.coordinates, place, wasInside)
      known.push(place.id)
      if (nowInside) inside.push(place.id)
      if (!lastJudgedAt || !wasKnown || wasInside === nowInside) continue
      if (!wanted.includes(place.id)) continue
      events.push({
        geofenceId: place.id,
        geofenceLabel: place.label,
        memberId: member.id,
        eventType: nowInside ? 'arrival' : 'departure',
        occurredAt: whenMoved(member, place.id, nowInside, lastJudgedAt, location.recordedAt),
      })
    }
    const judgedAt = isJudged ? location.recordedAt : lastJudgedAt
    const { recordedAt } = location
    presence.push({
      memberId: member.id,
      recordedAt,
      ...(judgedAt ? { judgedAt } : {}),
      known,
      inside,
    })
  }

  return { state: { ...state, places: watched, presence, shapes: places.map(shapeOf) }, events }
}
