import {
  MAX_CLOCK_SKEW_MS,
  MAX_KEPT_VISITS,
  VISIT_CONFIRM_MS,
  VISIT_GAP_MS,
  VISIT_RETENTION_DAYS,
} from '../constants'
import type { Geofence } from '../schemas/geofence.schema'
import type { Location } from '../schemas/location.schema'
import type { PlaceVisit, VisitDating, VisitState, VisitTrack } from '../schemas/visit.schema'
import { canJudge, isInside } from './place-presence'

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Visits in the order they happened. Leaving one place and reaching another can be dated alike, as
 * by one location that shows both: the departure comes first, so the arrival is where they are.
 */
export function visitOrder(a: PlaceVisit, b: PlaceVisit): number {
  const byTime = Date.parse(a.at) - Date.parse(b.at)
  if (byTime !== 0) return byTime
  return a.kind === b.kind ? 0 : a.kind === 'left' ? -1 : 1
}

/** The history with `added` in it, oldest first, the newest `MAX_KEPT_VISITS` kept. */
export function withVisits(
  visits: readonly PlaceVisit[],
  added: readonly PlaceVisit[],
): PlaceVisit[] {
  return [...visits, ...added].sort(visitOrder).slice(-MAX_KEPT_VISITS)
}

/** A visit to the place `track` follows, in or out, with the time `dated` gives it. */
export function visitTo(track: VisitTrack, inside: boolean, dated: VisitDating): PlaceVisit {
  return {
    placeId: track.id,
    label: track.label,
    ...(track.icon ? { icon: track.icon } : {}),
    kind: inside ? 'arrived' : 'left',
    at: dated.at,
    ...(dated.approx ? { approx: dated.approx } : {}),
  }
}

/**
 * The time a change first seen at `seenAt` is to have, where the phone saw nothing of this place
 * for longer than `VISIT_GAP_MS` before then: it happened at some moment in that silence. A
 * departure is dated by the last time the phone was seen inside, as after it; an arrival by when
 * it was first seen there, as by it. Undefined where the phone was watching all along.
 */
export function gapDating(
  track: VisitTrack,
  inside: boolean,
  seenAt: string,
  lastFixAt: string | undefined,
): VisitDating | undefined {
  const before = track.seenAt ?? lastFixAt
  if (before === undefined || Date.parse(seenAt) - Date.parse(before) <= VISIT_GAP_MS) {
    return undefined
  }
  return inside ? { at: seenAt, approx: 'by' } : { at: before, approx: 'after' }
}

/**
 * A place as it now is, carrying on from what was known about it. One the admin moved or resized
 * starts again, unknown: being inside the old circle says nothing about the new one, and the
 * phone has not yet been asked to watch the new one's edge.
 */
function trackOf(place: Geofence, previous: VisitTrack | undefined): VisitTrack {
  const { id, label, icon, center, radiusMeters } = place
  const track: VisitTrack = {
    id,
    label,
    ...(icon ? { icon } : {}),
    center: { latitude: center.latitude, longitude: center.longitude },
    radiusMeters,
  }
  const unchanged =
    previous !== undefined &&
    previous.radiusMeters === radiusMeters &&
    previous.center.latitude === center.latitude &&
    previous.center.longitude === center.longitude
  if (!unchanged) return track
  const { inside, pending, seenAt, watchedFrom } = previous
  return {
    ...track,
    ...(inside === undefined ? {} : { inside }),
    ...(pending ? { pending } : {}),
    ...(seenAt ? { seenAt } : {}),
    ...(watchedFrom ? { watchedFrom } : {}),
  }
}

/** One recorded after the last used, and not in the future: a phone's clock can be a little off. */
function isNews(fix: Location, lastFixAt: string | undefined, now: Date): boolean {
  const recordedAt = Date.parse(fix.recordedAt)
  if (recordedAt > now.getTime() + MAX_CLOCK_SKEW_MS) return false
  return lastFixAt === undefined || recordedAt > Date.parse(lastFixAt)
}

/**
 * Judges one place against a new location. A change, in or out, counts only once it has held for
 * `VISIT_CONFIRM_MS`, and is dated when it was first seen, or as `gapDating` says where it was
 * first seen after a silence; a location that goes back to how things stood forgets it, so a stray
 * fix or driving past makes no visit. The first answer about a place is where things stand, not
 * an arrival. A location no newer than the phone's crossing of the place's edge says nothing new.
 */
function judge(
  track: VisitTrack,
  fix: Location,
  lastFixAt: string | undefined,
): { track: VisitTrack; visit: PlaceVisit | null } {
  if (!canJudge(fix.coordinates, track)) return { track, visit: null }
  if (track.seenAt !== undefined && Date.parse(fix.recordedAt) <= Date.parse(track.seenAt)) {
    return { track, visit: null }
  }
  const inside = isInside(fix.coordinates, track, track.inside === true)
  const { pending, ...settled } = track
  const seen = { ...settled, seenAt: fix.recordedAt }
  if (inside === track.inside) return { track: seen, visit: null }
  if (pending?.inside !== inside) {
    const dated =
      track.inside === undefined ? undefined : gapDating(track, inside, fix.recordedAt, lastFixAt)
    const started = { inside, since: fix.recordedAt, ...(dated ? { dated } : {}) }
    return { track: { ...seen, pending: started }, visit: null }
  }
  if (Date.parse(fix.recordedAt) - Date.parse(pending.since) < VISIT_CONFIRM_MS) {
    return { track: { ...seen, pending }, visit: null }
  }
  const visit =
    track.inside === undefined
      ? null
      : visitTo(track, inside, pending.dated ?? { at: pending.since })
  return { track: { ...seen, inside }, visit }
}

/** One location judged against every place, if it is news. */
function noteFix(state: VisitState, fix: Location, now: Date): VisitState {
  if (!isNews(fix, state.lastFixAt, now)) return state
  const judged = state.places.map((track) => judge(track, fix, state.lastFixAt))
  const added = judged.flatMap(({ visit }) => (visit ? [visit] : []))
  return {
    ...state,
    lastFixAt: fix.recordedAt,
    places: judged.map(({ track }) => track),
    visits: added.length > 0 ? withVisits(state.visits, added) : state.visits,
  }
}

/**
 * Notes this phone's own arrivals at and departures from the group's places, from locations it
 * recorded, and forgets visits older than `VISIT_RETENTION_DAYS`. The phone can hand over several
 * at once, as after holding them back to save power: each is judged, oldest first.
 *
 * `places` is the group's list as last received; null when there is none this time, as when a sync
 * failed, and then the places as last seen still count. With no new location, or none that is
 * news, nothing is judged but the list and the history are still brought up to date.
 */
export function noteVisits(
  state: VisitState,
  fixes: readonly Location[],
  places: readonly Geofence[] | null,
  now: Date,
): VisitState {
  const since = now.getTime() - VISIT_RETENTION_DAYS * MS_PER_DAY
  const kept = state.visits.filter((visit) => Date.parse(visit.at) >= since)
  const tracks =
    places === null
      ? state.places
      : places.map((place) =>
          trackOf(
            place,
            state.places.find((t) => t.id === place.id),
          ),
        )
  const oldestFirst = [...fixes].sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))
  return oldestFirst.reduce((noted, fix) => noteFix(noted, fix, now), {
    ...state,
    places: tracks,
    visits: kept,
  })
}
