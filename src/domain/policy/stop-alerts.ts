import { RECENT_MOVE_MS, VISIT_RETENTION_DAYS } from '../constants'
import type { AlertState } from '../schemas/alerts.schema'
import type { MemberId } from '../schemas/crypto.schema'
import type { GroupMember } from '../schemas/member.schema'
import type { StopEvent, StopHeard } from '../schemas/stop-alert.schema'
import type { Stop } from '../schemas/stop.schema'
import { maySee } from './person-alerts'
import { isSameStop } from './stop-sharing'

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** A stop to tell of now. */
export interface StopToTell {
  readonly event: StopEvent
  readonly stop: Stop
  /** Whether its alert says where (`PersonAlerts.stopNames`). */
  readonly named: boolean
  /** The address looked up for it before, as for the alert that they had stopped. */
  readonly address: string | undefined
}

export interface StopsJudgement {
  /** The state to remember for next time. */
  readonly state: AlertState
  readonly tell: readonly StopToTell[]
}

type Latest = NonNullable<StopHeard['latest']>

/** What is remembered of `stop`, with the address already looked up for it. */
const latestOf = (stop: Stop, address?: string): Latest => ({
  start: stop.start,
  end: stop.end,
  ...(stop.open ? {} : { left: true as const }),
  ...(address ? { address } : {}),
})

/**
 * What the latest stop of someone's calls for, given the one last heard of: that they stopped, or
 * left, or both where it was over by the time this phone heard of it. That they left is told
 * whenever it is learned, since the stop was known; one new to this phone only within
 * `RECENT_MOVE_MS`. One that carries on after they came back within minutes (`STOP_MERGE_MS`) is
 * not told again, until they leave it again.
 */
function eventOf(stop: Stop, known: Latest | undefined, now: Date): StopEvent['event'] | null {
  if (known && isSameStop(known, stop)) return known.left || stop.open ? null : 'left'
  if (now.getTime() - Date.parse(stop.end) > RECENT_MOVE_MS) return null
  return stop.open ? 'stopped' : 'both'
}

/** Whether `stop` is what is heard of now: not one that began before the last heard of. */
const isNews = (stop: Stop, known: Latest | undefined) =>
  !known || isSameStop(known, stop) || Date.parse(stop.start) > Date.parse(known.start)

/**
 * Works out, from the stops this phone holds of the others (`keepSeenStops`, none in one of the
 * group's places), which to tell of to someone who asked to be told when a person stops and leaves.
 * Only of people this phone may see, and never its own person; what was kept of anyone else is
 * dropped. Only the latest stop of each counts. What they had done when the alert was turned on is
 * known, not news: the first judgement tells nothing.
 */
export function judgeStops(
  state: AlertState,
  members: readonly GroupMember[],
  stops: Readonly<Record<MemberId, readonly Stop[]>>,
  now: Date,
): StopsJudgement {
  const oldest = now.getTime() - VISIT_RETENTION_DAYS * MS_PER_DAY
  const tell: StopToTell[] = []
  const heard = members.flatMap((member): StopHeard[] => {
    const choice = state.people?.find((c) => c.memberId === member.id)
    if (!choice?.stops || !maySee(members, member)) return []
    const before = state.stops?.find((h) => h.memberId === member.id)
    // Forgotten once a stop as old would be.
    const known =
      before?.latest && Date.parse(before.latest.end) >= oldest ? before.latest : undefined
    const stop = stops[member.id]?.at(-1)
    if (!stop || !isNews(stop, known)) {
      return [{ memberId: member.id, ...(known ? { latest: known } : {}) }]
    }
    const address = known && isSameStop(known, stop) ? known.address : undefined
    const event = before ? eventOf(stop, known, now) : null
    if (event) {
      const { start, end, startApprox, endApprox } = stop
      const times = {
        start,
        end,
        ...(startApprox ? { startApprox } : {}),
        ...(endApprox ? { endApprox } : {}),
      }
      tell.push({
        event: { memberId: member.id, event, ...times },
        stop,
        named: choice.stopNames === true,
        address,
      })
    }
    return [{ memberId: member.id, latest: latestOf(stop, address) }]
  })
  const { stops: _before, ...rest } = state
  return { state: heard.length > 0 ? { ...rest, stops: heard } : rest, tell }
}

/** The state with the address found for `memberId`'s stop that began at `start`, if still the latest. */
export function withStopAddress(
  state: AlertState,
  memberId: MemberId,
  start: string,
  address: string,
): AlertState {
  if (!state.stops) return state
  const stops = state.stops.map((heard) =>
    heard.memberId === memberId && heard.latest?.start === start
      ? { ...heard, latest: { ...heard.latest, address } }
      : heard,
  )
  return { ...state, stops }
}
