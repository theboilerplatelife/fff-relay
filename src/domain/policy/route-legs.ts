import type { Stop } from '../schemas/stop.schema'
import type { PlaceVisit } from '../schemas/visit.schema'
import type { RoutePoint } from './trail'

/**
 * One row of someone's history: an arrival at or a departure from one of the group's places, or
 * a stop somewhere else.
 */
export type HistoryEntry =
  | { readonly kind: 'visit'; readonly visit: PlaceVisit }
  | { readonly kind: 'stop'; readonly stop: Stop }

/** When a row happened, in milliseconds since 1970: a visit's time, or when a stop began. */
export const entryTime = (entry: HistoryEntry): number =>
  Date.parse(entry.kind === 'visit' ? entry.visit.at : entry.stop.start)

const MS_PER_MINUTE = 60_000

/** The minute a time falls in, counted since 1970; an open end stays open. */
const minuteOf = (time: number) => Math.floor(time / MS_PER_MINUTE)

/**
 * When the route's way between two rows runs, in milliseconds since 1970: from when they set off
 * to when they got there, either end left open where the route itself begins or ends it.
 */
interface LegTimes {
  readonly from: number
  readonly to: number
}

/**
 * The times a row's leg runs between. Ways begin where someone set off (left a place, or ended a
 * stop) and end where they got somewhere (arrived at a place, or began a stop). An arrival's or a
 * stop's leg is the way there: from the latest setting off at or before it. A departure's is the
 * way on: to the first getting somewhere at or after it. A time marked "after" or "by" is taken as
 * it is.
 */
function legTimes(
  entry: HistoryEntry,
  visits: readonly PlaceVisit[],
  stops: readonly Stop[],
): LegTimes {
  const at = entryTime(entry)
  if (entry.kind === 'visit' && entry.visit.kind === 'left') {
    const got = [
      ...visits.filter((visit) => visit.kind === 'arrived').map((visit) => Date.parse(visit.at)),
      ...stops.map((stop) => Date.parse(stop.start)),
    ]
    return {
      from: at,
      to: got.reduce((to, time) => (time >= at && time < to ? time : to), Infinity),
    }
  }
  const setOff = [
    ...visits.filter((visit) => visit.kind === 'left').map((visit) => Date.parse(visit.at)),
    ...stops.map((stop) => Date.parse(stop.end)),
  ]
  return {
    from: setOff.reduce((from, time) => (time <= at && time > from ? time : from), -Infinity),
    to: at,
  }
}

/**
 * The part of a route that is one row's leg: for an arrival at a place or a stop, the way there,
 * from the end of the row before it (a departure, or the end of a stop) or from the route's start;
 * for a departure, the way on, to the next arrival or stop, or to the route's end. `route` is
 * oldest first, as `routeOf` gives it, and `visits` and `stops` are every row of the history, the
 * one picked among them.
 *
 * Points are minutes apart and say when only to the minute, so the leg takes in the last point of
 * a minute before it began and the first of the minute it ended or after, and so reaches what it
 * joins, and no further: no other leg's middle. A
 * line that breaks inside it, after a pause or a silence, still breaks; its first point begins a
 * line. None where it has no stretch of two points in one line to draw, and none for a row older
 * than the route, which is kept a day where the rows are kept a week.
 */
export function legOf(
  route: readonly RoutePoint[],
  entry: HistoryEntry,
  visits: readonly PlaceVisit[],
  stops: readonly Stop[],
): RoutePoint[] {
  const first = route[0]
  if (!first || entryTime(entry) < Date.parse(first.at)) return []
  const { from, to } = legTimes(entry, visits, stops)
  // A route's points say when to the minute, a row to the second: both are compared by the minute.
  const times = route.map((point) => minuteOf(Date.parse(point.at)))
  // The last point of a minute before it began, which is where it set off from: one of the very
  // minute may be on the way already. The route's first, where it began before the route.
  let start = 0
  times.forEach((time, index) => {
    if (time < minuteOf(from)) start = index
  })
  // The first point of the minute it ended, or after; the route's last, where it has not ended.
  const after = times.findIndex((time) => time >= minuteOf(to))
  const end = after === -1 ? times.length - 1 : after
  const leg = route.slice(start, end + 1)
  const drawn = leg.some((point, index) => index > 0 && !point.starts)
  return drawn ? leg.map((point, index) => (index === 0 ? { ...point, starts: true } : point)) : []
}
