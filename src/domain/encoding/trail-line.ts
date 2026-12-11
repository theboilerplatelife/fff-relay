import type { TrailLine } from '../schemas/trail.schema'
import { MAX_EPOCH_MINUTES } from '../where-been.constants'

/**
 * Writes a route as short text, and reads it back. Each point is its step from the one before:
 * latitude and longitude in ten-thousandths of a degree, and time in minutes, each a signed number
 * written five bits to a character, as in an encoded polyline, but in the base64url alphabet so
 * that the text needs no escaping in JSON. The first point's step is from zero, its time from
 * `t0`. A step back in time (written as -1 less the step) starts a new line: a route never goes
 * back in time, so it can say nothing else. Three to five characters a point, as a rule.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
/** Set on a character that is not the number's last. */
const MORE = 32
const LOW_BITS = 31
/** Five characters hold 25 bits: past any step a route can take. */
const MAX_CHARS_PER_NUMBER = 5
const MAX_LAT_E4 = 900_000
const MAX_LNG_E4 = 1_800_000

/** A point on a route as it is written: where, in ten-thousandths of a degree, and when. */
export interface LinePoint {
  readonly latE4: number
  readonly lngE4: number
  /** Minutes since 1970. */
  readonly minute: number
  /** It begins a new line: nothing is drawn between it and the point before. */
  readonly starts: boolean
}

function writeNumber(value: number, out: string[]): void {
  // Zigzag: 0, -1, 1, -2… as 0, 1, 2, 3…, so a small step either way is a short one.
  let rest = value < 0 ? -2 * value - 1 : 2 * value
  while (rest >= MORE) {
    out.push(ALPHABET.charAt((rest % MORE) | MORE))
    rest = Math.floor(rest / MORE)
  }
  out.push(ALPHABET.charAt(rest))
}

/** A route written out; the first point always begins a line, whatever it says. */
export function encodeTrail(points: readonly LinePoint[]): TrailLine {
  const [first] = points
  if (!first) return { t0: 0, line: '' }
  const out: string[] = []
  let previous = { latE4: 0, lngE4: 0, minute: first.minute }
  for (const [index, point] of points.entries()) {
    const step = point.minute - previous.minute
    writeNumber(point.latE4 - previous.latE4, out)
    writeNumber(point.lngE4 - previous.lngE4, out)
    writeNumber(index > 0 && point.starts ? -step - 1 : step, out)
    previous = point
  }
  return { t0: first.minute, line: out.join('') }
}

type Step = readonly [number, number, number]

/** The steps a line holds, three numbers each, or null where it is not one this writes. */
function readSteps(line: string): Step[] | null {
  const steps: Step[] = []
  let numbers: number[] = []
  let value = 0
  let scale = 1
  let chars = 0
  for (const char of line) {
    const digit = ALPHABET.indexOf(char)
    chars += 1
    if (digit < 0 || chars > MAX_CHARS_PER_NUMBER) return null
    value += (digit & LOW_BITS) * scale
    scale *= MORE
    if ((digit & MORE) !== 0) continue
    const number = value % 2 === 0 ? value / 2 : -(value + 1) / 2
    value = 0
    scale = 1
    chars = 0
    if (numbers.length < 2) numbers = [...numbers, number]
    else {
      // The two before it, always numbers: the third completes a step.
      const [dLat, dLng] = numbers as [number, number]
      steps.push([dLat, dLng, number])
      numbers = []
    }
  }
  return chars === 0 && numbers.length === 0 ? steps : null
}

/**
 * The points a route says, oldest first, or null where it is not a route: text this does not
 * write, a number cut off, a point off the globe or past `MAX_EPOCH_MINUTES`, or a first point
 * not at `t0`.
 */
export function decodeTrail(trail: TrailLine): LinePoint[] | null {
  const steps = readSteps(trail.line)
  if (steps === null) return null
  const points: LinePoint[] = []
  let previous = { latE4: 0, lngE4: 0, minute: trail.t0 }
  for (const [index, [dLat, dLng, written]] of steps.entries()) {
    const starts = written < 0
    const step = starts ? -written - 1 : written
    const point = {
      latE4: previous.latE4 + dLat,
      lngE4: previous.lngE4 + dLng,
      minute: previous.minute + step,
      starts: index === 0 || starts,
    }
    if (Math.abs(point.latE4) > MAX_LAT_E4 || Math.abs(point.lngE4) > MAX_LNG_E4) return null
    // A step may be any number its characters can write: a time no date can hold is not one.
    if (point.minute > MAX_EPOCH_MINUTES) return null
    if (index === 0 && step !== 0) return null
    points.push(point)
    previous = point
  }
  return points
}
