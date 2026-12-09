import { ARRIVAL_WORD_WAIT_MS, VISIT_CONFIRM_MS } from '../constants'
import type { GroupMember } from '../schemas/member.schema'

const MS_PER_SECOND = 1000

/**
 * When a member may have arrived at or left a place, as far as this phone can tell: after the last
 * location it judged them by (`from`), and by the one that shows it (`to`).
 */
export interface MoveWindow {
  readonly from: string
  readonly to: string
}

/**
 * When a member's own phone says they arrived at (`arrived`) or left a place within `window`: the
 * latest, if it says several, and undefined if it says nothing of it there. Their phone saw it
 * happen (`moves`); this phone sees only their latest location, which can be minutes newer.
 * Anything outside the window is about another time they came or went, or is not true.
 *
 * `from` is the last location that could be judged against any place. Where that one was too
 * vague for this place and precise enough for a larger one, a true time before it is turned away
 * too, and the alert is dated by the location: later than it happened, never earlier.
 */
export function toldMove(
  member: GroupMember,
  placeId: string,
  arrived: boolean,
  window: MoveWindow,
): string | undefined {
  const said = (member.moves ?? [])
    .filter(([id, kind]) => id === placeId && (kind === 1) === arrived)
    .map(([, , seconds]) => seconds)
  return latestWithin(said, window)
}

/** The latest of `times` (in seconds) that falls within `window`, as a time; undefined with none. */
function latestWithin(times: readonly number[], window: MoveWindow): string | undefined {
  const earliest = Math.floor(Date.parse(window.from) / MS_PER_SECOND)
  const latest = Date.parse(window.to) / MS_PER_SECOND
  const within = times.filter((seconds) => seconds >= earliest && seconds <= latest)
  if (within.length === 0) return undefined
  return new Date(Math.max(...within) * MS_PER_SECOND).toISOString()
}

/**
 * When a member's own phone last saw them inside a place within `window`, before a departure it
 * did not see happen (`lastInside`), as after it went a while without a location. It tells how
 * long they stayed at least, never when they left.
 */
export function toldInside(
  member: GroupMember,
  placeId: string,
  window: MoveWindow,
): string | undefined {
  const said = (member.lastInside ?? [])
    .filter(([id]) => id === placeId)
    .map(([, , seconds]) => seconds)
  return latestWithin(said, window)
}

/** Whether someone who arrived at `since`, and was still there at `until`, stayed long enough. */
const held = (since: string, until: string) =>
  Date.parse(until) - Date.parse(since) >= VISIT_CONFIRM_MS

/** The later of two times, either of which may be missing. */
function later(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Date.parse(a) >= Date.parse(b) ? a : b
}

/** Where this phone last had a member in one place it had judged them against. */
export interface PlaceKnown {
  /** In it, with an arrival that held, or as this phone first found them. */
  readonly inside: boolean
  /** When they arrived, where they came in and that has not yet held. */
  readonly arriving: string | undefined
  /**
   * When this phone first saw them outside again, long enough after `arriving` to have stayed and
   * with no location between: it waits for their phone's word on which it was.
   */
  readonly out: string | undefined
}

/** An arrival or a departure to alert on, and when it happened. */
export interface PlaceMove {
  readonly arrived: boolean
  readonly at: string
}

/** Where a member stands in one place after a new location, and what happened. */
export interface PlaceJudged extends PlaceKnown {
  /** Oldest first. */
  readonly moves: readonly PlaceMove[]
}

const NOWHERE = { inside: false, arriving: undefined, out: undefined } as const

/**
 * What their phone's word makes of an arrival under way at `since`, with them seen outside since
 * (at `out`, if before this location): a stay, with its two alerts, or passing by, with none; and
 * undefined while it says nothing of it. A departure it saw (`left`) says when; where it did not
 * see them leave, the last time it saw them inside shows only that they stayed, and the location
 * that showed them outside dates the departure.
 */
function stayTold(
  member: GroupMember,
  placeId: string,
  since: string,
  left: string | undefined,
  gone: string | undefined,
  to: string,
): readonly PlaceMove[] | undefined {
  if (left !== undefined) {
    if (!held(since, left)) return []
    return [
      { arrived: true, at: since },
      { arrived: false, at: left },
    ]
  }
  if (gone === undefined) return undefined
  const stayed = toldInside(member, placeId, { from: since, to })
  if (stayed === undefined || !held(since, stayed)) return undefined
  return [
    { arrived: true, at: since },
    { arrived: false, at: gone },
  ]
}

/**
 * A member's arrivals at and departures from one place, from a new location that shows them in it
 * or not (`nowInside`), against where this phone last had them (`was`).
 *
 * An arrival is held, as their own phone holds it before it is a visit: it is alerted only once a
 * location shows them still inside `VISIT_CONFIRM_MS` after it, with the time it happened, and not
 * at all if one shows them outside before then, as when passing by. This phone waits on its own,
 * from their locations, so the rule is the same whoever sends them: a phone on an earlier build
 * counted an arrival its geofencing saw at once, and one whose person keeps their visits to
 * themselves tells only its last move. What their phone tells only dates it: when they arrived,
 * and, where it tells a later arrival there since this phone last judged them, that they left in
 * between and came back then, which starts the wait again.
 *
 * A location outside after the hold, with none inside since, as when their phone stopped
 * reporting just after arriving, is a stay only if their phone says so (`stayTold`): then the
 * arrival and the departure are both alerted. Its word may come after that location, since a
 * departure it sees by its locations must hold before it tells it, so this phone waits for it,
 * `ARRIVAL_WORD_WAIT_MS` of their locations at most (`out`). Without it, it is taken as passing
 * by: this phone may not have been sent, or woken for, every location in between.
 *
 * A departure, from a place where they had arrived, is alerted at once, dated as their phone
 * tells it, or else by the location.
 */
export function judgeArrival(
  member: GroupMember,
  placeId: string,
  was: PlaceKnown,
  nowInside: boolean,
  window: MoveWindow,
): PlaceJudged {
  if (was.inside) {
    if (nowInside) return { inside: true, arriving: undefined, out: undefined, moves: [] }
    const at = toldMove(member, placeId, false, window) ?? window.to
    return { ...NOWHERE, moves: [{ arrived: false, at }] }
  }
  // What their phone says of an arrival under way counts from when it began: it may tell of them
  // leaving some minutes after the location that showed it.
  const since = was.arriving
  const scope = since === undefined ? window : { from: since, to: window.to }
  const left = toldMove(member, placeId, false, scope)
  const gone = was.out ?? (nowInside ? undefined : window.to)
  const told =
    since === undefined ? undefined : stayTold(member, placeId, since, left, gone, window.to)
  const moves = told ?? []

  if (!nowInside) {
    // Told, never seen here, or outside before the arrival could have held: nothing to wait for.
    if (since === undefined || told !== undefined || gone === undefined || !held(since, gone)) {
      return { ...NOWHERE, moves }
    }
    const waited = Date.parse(window.to) - Date.parse(gone)
    if (waited > ARRIVAL_WORD_WAIT_MS) return { ...NOWHERE, moves }
    return { inside: false, arriving: since, out: gone, moves }
  }

  // Inside now, since the arrival under way, or a later one their phone tells: they left (as it
  // may tell too, or as this phone saw) and came back. After a departure and no arrival told
  // since, they came back at a time it does not tell, and this location dates it.
  const back = toldMove(member, placeId, true, window)
  const under = left === undefined && was.out === undefined ? since : undefined
  const isBack = back !== undefined && (left === undefined || Date.parse(back) >= Date.parse(left))
  const from = later(under, isBack ? back : undefined) ?? window.to
  if (!held(from, window.to)) return { inside: false, arriving: from, out: undefined, moves }
  return {
    inside: true,
    arriving: undefined,
    out: undefined,
    moves: [...moves, { arrived: true, at: from }],
  }
}
