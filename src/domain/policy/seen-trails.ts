import { MAX_CLOCK_SKEW_MS } from '../constants'
import type { MemberId } from '../schemas/crypto.schema'
import type { SeenTrail, SeenTrails, TrailLine } from '../schemas/trail.schema'
import { TRAIL_MAX_AGE_MS } from '../where-been.constants'
import { routeOf } from './trail'
import type { RoutePoint } from './trail'
import type { HeardVisits } from './visit-sharing'

/** A route message as this phone opened it: whose, when it was sent, and what it said. */
export interface HeardTrail {
  readonly from: MemberId
  readonly sentAt: string
  readonly trail: TrailLine | null
}

/** Other members' routes of the last day, to draw, by member id. */
export type RouteMap = Readonly<Record<MemberId, readonly RoutePoint[]>>

/** Whether a word sent at `sentAt` is newer than what is held, and neither old nor ahead. */
function isNewer(sentAt: string, held: SeenTrail | undefined, now: Date): boolean {
  const at = Date.parse(sentAt)
  if (at > now.getTime() + MAX_CLOCK_SKEW_MS || at < now.getTime() - TRAIL_MAX_AGE_MS) return false
  return held === undefined || at > Date.parse(held.sentAt)
}

/** The routes held, with `entry` in place of whatever was held of the same member. */
function withEntry(state: SeenTrails, entry: SeenTrail): SeenTrails {
  const others = state.members.filter((m) => m.memberId !== entry.memberId)
  return { ...state, members: [...others, entry] }
}

/**
 * The routes held, kept to who may be seen and to the last day: anyone not in `visible` is
 * forgotten, and so is a route sent more than `TRAIL_HOURS` ago.
 */
function kept(state: SeenTrails, visible: readonly MemberId[], now: Date): SeenTrails {
  const oldest = now.getTime() - TRAIL_MAX_AGE_MS
  const members = state.members.filter(
    (m) => visible.includes(m.memberId) && Date.parse(m.sentAt) >= oldest,
  )
  return { ...state, members }
}

/**
 * The routes held, once the route messages a phone asked for are read: each in place of the one
 * held from the same member, where it is newer, so that the relay serving an older one again
 * changes nothing, nor one from before they said they keep where they have been to themselves.
 * Only from members in `visible`, those this phone may see.
 */
export function takeTrails(
  state: SeenTrails,
  heard: readonly HeardTrail[],
  visible: readonly MemberId[],
  now: Date,
): SeenTrails {
  const taken = heard.reduce((held, { from, sentAt, trail }) => {
    const current = held.members.find((m) => m.memberId === from)
    if (!visible.includes(from) || !isNewer(sentAt, current, now)) return held
    return withEntry(held, { memberId: from, sentAt, trail })
  }, state)
  return kept(taken, visible, now)
}

/**
 * The routes held, after a sync: a location message that leaves visits out, newer than what is
 * held of its sender, says they keep where they have been to themselves now, and the route is
 * forgotten until one sent after it says otherwise. Someone already held as keeping theirs back
 * is held so as of the newest such message: they may have shared again and stopped since, and a
 * route sent in between must not be taken. The same message heard again is no newer and changes
 * nothing, so what is stored is not written again at every sync. Anyone this phone may no longer
 * see is forgotten too.
 */
export function keepSeenTrails(
  state: SeenTrails,
  heard: readonly HeardVisits[],
  visible: readonly MemberId[],
  now: Date,
): SeenTrails {
  const withheld = heard
    .filter((message) => message.visits === undefined)
    .map(({ from, sentAt }) => ({ from, sentAt, trail: null }))
  return takeTrails(state, withheld, visible, now)
}

/** The routes to draw, of the last day, by member: none for those who keep theirs. */
export function routesOf(state: SeenTrails, now: Date): RouteMap {
  return Object.fromEntries(
    state.members.flatMap((m) => (m.trail ? [[m.memberId, routeOf(m.trail, now)]] : [])),
  )
}
