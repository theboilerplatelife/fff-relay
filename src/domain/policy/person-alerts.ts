import { LOCATION_RETENTION_HOURS, MAX_CLOCK_SKEW_MS } from '../constants'
import type {
  AlertState,
  LowBatteryEvent,
  PersonAlerts,
  PersonHeard,
  QuietEvent,
} from '../schemas/alerts.schema'
import type { MemberId } from '../schemas/crypto.schema'
import type { Location } from '../schemas/location.schema'
import type { GroupMember } from '../schemas/member.schema'
import { batteryStep } from './battery-alerts'

const MS_PER_HOUR = 60 * 60 * 1000

/** Whether any of a person's alerts is on. */
export function isPersonWatched(choice: PersonAlerts): boolean {
  return isPhoneWatched(choice) || choice.stops === true
}

/** Whether an alert about their phone is on: a low battery, or gone quiet. */
const isPhoneWatched = (choice: PersonAlerts): boolean =>
  choice.lowBattery === true || choice.quietHours !== undefined

/**
 * Whether this phone's person may see `member`'s location, by the member list: never their own,
 * and nobody's while this phone is not in the list. Alerts about a person follow visibility.
 */
export function maySee(members: readonly GroupMember[], member: GroupMember): boolean {
  const self = members.find((m) => m.isSelf)
  if (!self || member.isSelf) return false
  return self.canSee === 'everyone' || self.canSee.includes(member.id)
}

export interface PeopleJudgement {
  /** The state to remember for next time. */
  readonly state: AlertState
  /** Low batteries to tell of now. */
  readonly lowBattery: readonly LowBatteryEvent[]
  /**
   * Gone-quiet alerts to set, each in place of the one waiting for that person; one whose time
   * has passed shows at once.
   */
  readonly quiet: readonly QuietEvent[]
  /** Those whose gone-quiet alert, if one is still waiting, is no longer wanted. */
  readonly cancel: readonly MemberId[]
  /**
   * Those whose gone-quiet alert, shown already, was wrong: a location recorded before its time
   * has come in since. It is taken back from the notifications shown.
   */
  readonly takeBack: readonly MemberId[]
}

/** Older than the relay is meant to keep a location, and so than this device keeps a record. */
function isExpired(at: string, now: Date): boolean {
  return Date.parse(at) < now.getTime() - LOCATION_RETENTION_HOURS * MS_PER_HOUR
}

/**
 * The member's latest location, if it can be taken as heard from them: not stamped in the future
 * beyond a clock's error, nor older than a location is kept, nor older than the last one heard.
 * A relay that serves an old box again, so, moves nothing.
 */
function reportOf(member: GroupMember, kept: PersonHeard | undefined, now: Date): Location | null {
  const location = member.location
  if (!location) return null
  const at = Date.parse(location.recordedAt)
  if (at > now.getTime() + MAX_CLOCK_SKEW_MS || isExpired(location.recordedAt, now)) return null
  return kept && at < Date.parse(kept.seenAt) ? null : location
}

interface Judged {
  readonly record: PersonHeard
  readonly lowBattery?: LowBatteryEvent
  readonly quiet?: QuietEvent
  readonly takeBack: boolean
}

interface QuietStep {
  /** When the alert is set for. */
  readonly quietAt: string
  /** The alert to set, where it is not set for that time already. */
  readonly quiet?: QuietEvent
  readonly takeBack: boolean
}

/**
 * The gone-quiet part of one person's record. An episode runs from the latest location heard
 * until a newer one arrives, and its alert is set for that location's time plus the hours chosen.
 * A newer location starts a new episode; changing the hours moves an alert not yet shown, and
 * does nothing to one shown, which is shown once. A newer location recorded before a shown
 * alert's time proves that alert wrong.
 */
function judgeQuiet(
  memberId: MemberId,
  hours: number,
  seenAt: string,
  set: string | undefined,
  newer: Location | null,
  now: Date,
): QuietStep {
  const shown = set !== undefined && Date.parse(set) <= now.getTime()
  if (shown && newer === null) return { quietAt: set, takeBack: false }
  const takeBack = shown && newer !== null && Date.parse(newer.recordedAt) < Date.parse(set)
  const showAt = new Date(Date.parse(seenAt) + hours * MS_PER_HOUR).toISOString()
  if (set !== undefined && Date.parse(set) === Date.parse(showAt)) {
    return { quietAt: showAt, takeBack }
  }
  return { quietAt: showAt, takeBack, quiet: { memberId, seenAt, showAt } }
}

/** What to keep and to tell of one person this phone watches and may see, or null for nothing. */
function judgePerson(
  choice: PersonAlerts,
  member: GroupMember,
  previous: PersonHeard | undefined,
  now: Date,
): Judged | null {
  const kept = previous && !isExpired(previous.seenAt, now) ? previous : undefined
  const report = reportOf(member, kept, now)
  const seenAt = report?.recordedAt ?? kept?.seenAt
  // Nothing heard from them, ever or within a day: there is nothing to keep, and no time to tell.
  if (seenAt === undefined) return null
  const newer =
    report !== null && (!kept || Date.parse(report.recordedAt) > Date.parse(kept.seenAt))
      ? report
      : null

  // The latest location is judged again at every sync. The episode keeps a low battery from being
  // told twice, and one already low when the alert is turned on is told once.
  const battery = choice.lowBattery
    ? batteryStep(kept?.lowTold === true, report ? member.battery : undefined)
    : { told: false, tell: null }
  const quiet =
    choice.quietHours === undefined
      ? undefined
      : judgeQuiet(member.id, choice.quietHours, seenAt, kept?.quietAt, newer, now)

  const record: PersonHeard = {
    memberId: member.id,
    seenAt,
    ...(battery.told ? { lowTold: true as const } : {}),
    ...(quiet ? { quietAt: quiet.quietAt } : {}),
  }
  return {
    record,
    takeBack: quiet?.takeBack === true,
    ...(battery.tell === null
      ? {}
      : { lowBattery: { memberId: member.id, percent: battery.tell, recordedAt: seenAt } }),
    ...(quiet?.quiet ? { quiet: quiet.quiet } : {}),
  }
}

/**
 * Works out, from the group as this device just saw it, the low-battery and gone-quiet alerts of
 * the people this person watches. Only people this phone may see, and never its own person; what
 * was kept of someone it may no longer see is dropped, and of someone who left, their alerts too.
 * Silence is judged the same whatever its cause: a box that is gone (paused, or older than a day)
 * and one that stays as it was give the same alert, and it never says which.
 */
export function judgePeople(
  state: AlertState,
  members: readonly GroupMember[],
  now: Date,
): PeopleJudgement {
  const people = (state.people ?? []).filter(
    (choice) =>
      isPersonWatched(choice) && members.some((m) => m.id === choice.memberId && !m.isSelf),
  )
  const before = state.heard ?? []
  const heard: PersonHeard[] = []
  const lowBattery: LowBatteryEvent[] = []
  const quiet: QuietEvent[] = []
  const takeBack: MemberId[] = []

  for (const member of members) {
    const choice = people.find((c) => c.memberId === member.id)
    if (!choice || !isPhoneWatched(choice) || !maySee(members, member)) continue
    const previous = before.find((h) => h.memberId === member.id)
    const judged = judgePerson(choice, member, previous, now)
    if (!judged) continue
    heard.push(judged.record)
    if (judged.lowBattery) lowBattery.push(judged.lowBattery)
    if (judged.quiet) quiet.push(judged.quiet)
    if (judged.takeBack) takeBack.push(member.id)
  }

  // A gone-quiet alert set for someone no longer watched, or seen, waits no longer.
  const cancel = before
    .filter((h) => h.quietAt && !heard.some((n) => n.memberId === h.memberId && n.quietAt))
    .map((h) => h.memberId)
  const { people: _people, heard: _heard, ...rest } = state
  return {
    state: {
      ...rest,
      ...(people.length > 0 ? { people } : {}),
      ...(heard.length > 0 ? { heard } : {}),
    },
    lowBattery,
    quiet,
    cancel,
    takeBack,
  }
}

/**
 * The state with the gone-quiet times of the records `forget` picks forgotten, so that the next
 * judgement sets those alerts again, as for one that could not be set. A time that has passed
 * stays wherever the alert showed, since it is shown once.
 */
export function forgetQuietTimes(
  state: AlertState,
  forget: (memberId: MemberId, quietAt: string) => boolean,
): AlertState {
  if (!state.heard) return state
  const heard = state.heard.map((record) => {
    if (!record.quietAt || !forget(record.memberId, record.quietAt)) return record
    const { quietAt: _forgotten, ...rest } = record
    return rest
  })
  return { ...state, heard }
}
