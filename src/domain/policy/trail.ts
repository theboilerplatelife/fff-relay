import { MAX_CLOCK_SKEW_MS, VISIT_GAP_MS } from '../constants'
import { decodeTrail, encodeTrail } from '../encoding/trail-line'
import type { LinePoint } from '../encoding/trail-line'
import type { Location } from '../schemas/location.schema'
import type { OwnTrail, TrailLine, TrailPoint } from '../schemas/trail.schema'
import {
  TRAIL_FIX_ACCURACY_METERS,
  TRAIL_MAX_AGE_MS,
  TRAIL_MAX_LINE_CHARS,
  TRAIL_MAX_POINTS,
  TRAIL_MIN_METERS,
  TRAIL_MIN_MS,
} from '../where-been.constants'
import { distanceMeters } from './place-presence'

const E4 = 10_000
const MS_PER_SECOND = 1000
const SECONDS_PER_MINUTE = 60
const RADIANS_PER_DEGREE = Math.PI / 180

const atOf = (point: TrailPoint) => point[2] * MS_PER_SECOND
const spotOf = (point: TrailPoint) => ({ latitude: point[0] / E4, longitude: point[1] / E4 })
// Called only with an index the route has.
const startsLine = (points: readonly TrailPoint[], index: number) =>
  index === 0 || (points[index] as TrailPoint)[3] === 1

/** A route's points as they are written out (`encodeTrail`). */
export function linePointsOf(points: readonly TrailPoint[]): LinePoint[] {
  return points.map(([latE4, lngE4, seconds, starts]) => ({
    latE4,
    lngE4,
    minute: Math.floor(seconds / SECONDS_PER_MINUTE),
    starts: starts === 1,
  }))
}

/** The area of the triangle three points make, roughly, in squared ten-thousandths of a degree. */
function area(a: TrailPoint, b: TrailPoint, c: TrailPoint): number {
  const scale = Math.cos((b[0] / E4) * RADIANS_PER_DEGREE)
  const [ax, bx, cx] = [a[1] * scale, b[1] * scale, c[1] * scale]
  return Math.abs((bx - ax) * (c[0] - a[0]) - (cx - ax) * (b[0] - a[0])) / 2
}

/**
 * How much the route's shape needs a point: the area it adds between its neighbours (Visvalingam).
 * A point on its own, between two breaks, adds nothing; the ends of a line are kept.
 */
function weight(points: readonly TrailPoint[], index: number): number {
  const first = startsLine(points, index)
  const last = index === points.length - 1 || startsLine(points, index + 1)
  if (first && last) return 0
  if (first || last) return Infinity
  // Neither end of its line, so a point comes before it and one after.
  const [before, point, after] = points.slice(index - 1, index + 2) as [
    TrailPoint,
    TrailPoint,
    TrailPoint,
  ]
  return area(before, point, after)
}

const tooLong = (points: readonly TrailPoint[]) =>
  points.length > TRAIL_MAX_POINTS ||
  encodeTrail(linePointsOf(points)).line.length > TRAIL_MAX_LINE_CHARS

/**
 * The route held to `TRAIL_MAX_POINTS` and `TRAIL_MAX_LINE_CHARS`: while past either, the point in
 * its older half that changes its shape least goes, or the oldest where every one there is the end
 * of a line.
 */
export function thinned(points: readonly TrailPoint[]): TrailPoint[] {
  let route = [...points]
  while (tooLong(route)) {
    const half = Math.ceil(route.length / 2)
    let least = 0
    for (let index = 1; index < half; index += 1) {
      if (weight(route, index) < weight(route, least)) least = index
    }
    // Only a point inside a line, a point on its own, or the very first goes: no line loses
    // the point it begins at while it goes on.
    route = route.filter((_, index) => index !== least)
  }
  return route
}

/**
 * Adds to this phone's route from `fixes`, the new locations (`newFixes`), oldest first, and drops
 * points older than `TRAIL_HOURS`. A location is a point only where it is sure to
 * `TRAIL_FIX_ACCURACY_METERS`, and at least `TRAIL_MIN_METERS` and `TRAIL_MIN_MS` from the last
 * point kept. A point begins a new line after a pause (`breakNext`), or where the phone was not
 * seen for longer than `VISIT_GAP_MS` before it: nothing is drawn across either. Seen means by a
 * location sure enough to be a point (`fixAt`, kept from one batch to the next): the first after
 * a silence is often too coarse to be one, and must not end the silence.
 */
export function noteTrail(
  trail: OwnTrail | undefined,
  fixes: readonly Location[],
  previousAt: string | undefined,
  now: Date,
): OwnTrail {
  const oldest = now.getTime() - TRAIL_MAX_AGE_MS
  let points = (trail?.points ?? []).filter((point) => atOf(point) >= oldest)
  let breakNext = trail?.breakNext === true
  let fixAt = trail?.fixAt
  const seen = fixAt ?? previousAt
  let before = seen === undefined ? undefined : Date.parse(seen)
  for (const fix of fixes) {
    if ((fix.coordinates.accuracy ?? 0) > TRAIL_FIX_ACCURACY_METERS) continue
    const at = Date.parse(fix.recordedAt)
    const silent = before !== undefined && at - before > VISIT_GAP_MS
    before = at
    fixAt = fix.recordedAt
    const last = points.at(-1)
    const near =
      last !== undefined &&
      (at - atOf(last) < TRAIL_MIN_MS ||
        distanceMeters(fix.coordinates, spotOf(last)) < TRAIL_MIN_METERS)
    if (near) continue
    const starts = last !== undefined && (breakNext || silent) ? 1 : 0
    const { latitude, longitude } = fix.coordinates
    const seconds = Math.floor(at / MS_PER_SECOND)
    points = thinned([
      ...points,
      [Math.round(latitude * E4), Math.round(longitude * E4), seconds, starts],
    ])
    breakNext = false
  }
  const { breakNext: _was, points: _points, fixAt: _seen, ...sent } = trail ?? {}
  return {
    ...sent,
    points,
    ...(fixAt === undefined ? {} : { fixAt }),
    ...(breakNext ? { breakNext: true as const } : {}),
  }
}

/**
 * The route as a route message tells it: its points of the last `TRAIL_HOURS` from `sharedFrom`
 * on, the latest of when its person last turned sharing back on and when their phone began to
 * note it, written out. Past `TRAIL_MAX_LINE_CHARS`, as cutting its start can make it by a few
 * characters, its oldest points go.
 */
export function trailToShare(
  points: readonly TrailPoint[],
  sharedFrom: string | undefined,
  now: Date,
): TrailLine {
  const from = Math.max(
    now.getTime() - TRAIL_MAX_AGE_MS,
    sharedFrom === undefined ? -Infinity : Date.parse(sharedFrom),
  )
  let shown = points.filter((point) => atOf(point) >= from)
  let line = encodeTrail(linePointsOf(shown))
  while (line.line.length > TRAIL_MAX_LINE_CHARS) {
    shown = shown.slice(1)
    line = encodeTrail(linePointsOf(shown))
  }
  return line
}

/** A point of a route to draw: where, when, and whether a line begins at it. */
export interface RoutePoint {
  readonly latitude: number
  readonly longitude: number
  readonly at: string
  readonly starts: boolean
}

/**
 * The points of a route a message told, of the last `TRAIL_HOURS` before `now`, oldest first;
 * none where it is not a route (`decodeTrail`). One dated ahead of `now`, beyond what two clocks
 * may differ by, is not drawn: nobody has been there yet. The first kept begins a line.
 */
export function routeOf(trail: TrailLine, now: Date): RoutePoint[] {
  const oldest = now.getTime() - TRAIL_MAX_AGE_MS
  const latest = now.getTime() + MAX_CLOCK_SKEW_MS
  const points = (decodeTrail(trail) ?? []).filter((point) => {
    const at = point.minute * SECONDS_PER_MINUTE * MS_PER_SECOND
    return at >= oldest && at <= latest
  })
  return points.map((point, index) => ({
    latitude: point.latE4 / E4,
    longitude: point.lngE4 / E4,
    at: new Date(point.minute * SECONDS_PER_MINUTE * MS_PER_SECOND).toISOString(),
    starts: index === 0 || point.starts,
  }))
}

/** This phone's own route, to draw, as `routeOf` gives another's. */
export function ownRoute(points: readonly TrailPoint[], now: Date): RoutePoint[] {
  return routeOf(trailToShare(points, undefined, now), now)
}
