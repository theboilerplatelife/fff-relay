import { z } from 'zod'
import {
  MAX_GEOFENCES,
  MAX_GROUP_MEMBERS,
  MAX_GROUP_NAME_LENGTH,
  MAX_WATCHED_PLACES,
  QUIET_HOURS,
} from '../constants'
import { callsStateSchema, seenCallSchema } from './call.schema'
import { coordinatesSchema, timestampSchema } from './common.schema'
import { groupIdSchema, memberIdSchema, randomIdSchema } from './crypto.schema'
import { geofenceEventSchema } from './geofence.schema'
import { batterySchema } from './location.schema'
import { displayNameSchema } from './member.schema'
import { stopEventSchema, stopHeardSchema } from './stop-alert.schema'
import { stopNameSchema } from './stop.schema'

const placeIdsSchema = z.array(randomIdSchema).max(MAX_GEOFENCES)

/**
 * A member seen coming into a place, whose arrival has not yet held for `VISIT_CONFIRM_MS`: which
 * place, and when they arrived, as their phone said or the location that showed it. And, once
 * they are seen outside with no location between, after long enough to have stayed, when that
 * was (`out`): kept until their phone says whether they stayed, for `ARRIVAL_WORD_WAIT_MS` at
 * most.
 */
export const arrivalUnderWaySchema = z.object({
  id: randomIdSchema,
  since: timestampSchema,
  out: timestampSchema.optional(),
})
export type ArrivalUnderWay = z.infer<typeof arrivalUnderWaySchema>

/**
 * What this device last worked out about one member: which places they were
 * inside, from a location recorded at `recordedAt`. It is the latest answer
 * only, never a history.
 */
export const memberPresenceSchema = z.object({
  memberId: memberIdSchema,
  recordedAt: timestampSchema,
  /**
   * When the last location that could be judged against at least one place was recorded. One
   * too vague to judge any place moves `recordedAt` on and leaves this. Absent on a record kept
   * before this was, and until a location has been judged.
   */
  judgedAt: timestampSchema.optional(),
  /** The places that existed then. A place first seen later raises no alert. */
  known: placeIdsSchema,
  inside: placeIdsSchema,
  /**
   * The places they came into whose arrival has not yet held, which are not in `inside`: no alert
   * shows until it has, and none if they are seen outside first, as when passing by, unless their
   * phone then says they stayed. Absent while there is none, and on a record kept before arrivals
   * waited.
   */
  arriving: z.array(arrivalUnderWaySchema).max(MAX_GEOFENCES).optional(),
})
export type MemberPresence = z.infer<typeof memberPresenceSchema>

/**
 * Where a place was, and how big, when this device last judged anyone against it. A place the
 * admin since moved or resized is judged afresh: someone who did not move raises no alert.
 */
export const placeShapeSchema = z.object({
  id: randomIdSchema,
  center: coordinatesSchema,
  radiusMeters: z.number(),
})
export type PlaceShape = z.infer<typeof placeShapeSchema>

/** After how many hours with nothing from someone's phone their gone-quiet alert shows. */
export const quietHoursSchema = z.literal(QUIET_HOURS)
export type QuietHours = z.infer<typeof quietHoursSchema>

/**
 * The alerts this person turned on for one other member: a low battery, gone quiet after how many
 * hours, and their stops, and whether those alerts say where, which has each stop's spot looked up
 * by itself (`stopNames`). Kept on this device only, like the places they watch.
 */
export const personAlertsSchema = z.object({
  memberId: memberIdSchema,
  lowBattery: z.literal(true).optional(),
  quietHours: quietHoursSchema.optional(),
  stops: z.literal(true).optional(),
  stopNames: z.literal(true).optional(),
})
export type PersonAlerts = z.infer<typeof personAlertsSchema>

/**
 * What this device last heard from one member it watches and may see: when their latest location
 * was recorded, whether it has told of a low battery since one at `LOW_BATTERY_CLEAR_PERCENT` or
 * more, and when it set their gone-quiet alert to show. No battery level and no place. The latest
 * answer only, kept no longer than a location is.
 */
export const personHeardSchema = z.object({
  memberId: memberIdSchema,
  seenAt: timestampSchema,
  lowTold: z.literal(true).optional(),
  quietAt: timestampSchema.optional(),
})
export type PersonHeard = z.infer<typeof personHeardSchema>

/** Everything this device keeps in order to raise arrival and departure alerts. */
export const alertStateSchema = z.object({
  /** The places this person asked to be alerted about. Nobody else learns this. */
  places: z.array(randomIdSchema).max(MAX_WATCHED_PLACES),
  presence: z.array(memberPresenceSchema).max(MAX_GROUP_MEMBERS),
  /**
   * The person agreed, with what that means on screen, to the relay waking this phone for
   * their alerts. Absent until then, which is how alerts turned on in earlier builds start.
   */
  wake: z.literal(true).optional(),
  /** The places' shapes as last judged against. Absent until then, and on earlier builds. */
  shapes: z.array(placeShapeSchema).max(MAX_GEOFENCES).optional(),
  /**
   * When this phone last gave its relay its push token sealed for FFF's wake-up forwarder: a time
   * and nothing else, so that it seals it again before the forwarder stops taking it
   * (`WAKE_TOKEN_RESEAL_MS`). Absent on a relay that does not forward, and on earlier builds.
   */
  pushSealedAt: timestampSchema.optional(),
  /**
   * When this phone last set out to seal that token again from the background, so a try that
   * could not be made is made again only an hour later (`WAKE_TOKEN_RESEAL_RETRY_MS`). Dropped
   * once a token is given.
   */
  pushResealTriedAt: timestampSchema.optional(),
  /** The people this person asked to be alerted about. Absent while there are none. */
  people: z.array(personAlertsSchema).max(MAX_GROUP_MEMBERS).optional(),
  /** What was last heard from each of them this device may see. Absent while there is nothing. */
  heard: z.array(personHeardSchema).max(MAX_GROUP_MEMBERS).optional(),
  /** The latest stop of each of them whose stops are alerted about. Absent while there is none. */
  stops: z.array(stopHeardSchema).max(MAX_GROUP_MEMBERS).optional(),
  /** What this device keeps for calls, alerts on or not. Absent until there is any. */
  calls: callsStateSchema.optional(),
})
export type AlertState = z.infer<typeof alertStateSchema>

export const EMPTY_ALERT_STATE: AlertState = { places: [], presence: [] }

/** Who an alert is about, as it is shown: the member's name, if known. */
const alertNameShape = {
  memberName: displayNameSchema.nullable(),
  /**
   * Whether `memberName` is one the admin approved or gave, or the admin's own. A name the member
   * chose that the admin has not yet approved is shown as such, since anyone could choose it.
   */
  nameApproved: z.boolean(),
}

/** An arrival or departure ready to show: the event plus the member's name, if known. */
export const placeAlertSchema = geofenceEventSchema.extend(alertNameShape)
export type PlaceAlert = z.infer<typeof placeAlertSchema>

/** A member's phone reported a low battery: how full, and when that location was recorded. */
export const lowBatteryEventSchema = z.object({
  memberId: memberIdSchema,
  percent: batterySchema.shape.percent,
  recordedAt: timestampSchema,
})
export type LowBatteryEvent = z.infer<typeof lowBatteryEventSchema>
export const lowBatteryAlertSchema = lowBatteryEventSchema.extend(alertNameShape)
export type LowBatteryAlert = z.infer<typeof lowBatteryAlertSchema>

/**
 * A gone-quiet alert to set: when the latest location this device heard from the member was
 * recorded, and when to show that nothing has come since, at once if that time has passed.
 */
export const quietEventSchema = z.object({
  memberId: memberIdSchema,
  seenAt: timestampSchema,
  showAt: timestampSchema,
})
export type QuietEvent = z.infer<typeof quietEventSchema>
export const quietAlertSchema = quietEventSchema.extend(alertNameShape)
export type QuietAlert = z.infer<typeof quietAlertSchema>

/** A stop to tell of, ready to show: with the member's name, and where, if asked for. */
export const stopAlertSchema = stopEventSchema.extend(alertNameShape).extend({
  /**
   * Where it was, for someone who asked for that: the name the stop goes by on this phone
   * (`stopCalled`), or its address. Null otherwise, and where none was found.
   */
  where: stopNameSchema.extend({ byThem: z.boolean() }).nullable(),
})
export type StopAlert = z.infer<typeof stopAlertSchema>

/**
 * Which group a notification is about: its id, which the notification keeps so that a tap on it
 * opens that group, and, on a phone in more than one group, its name, on one line with nothing
 * hidden in it (`plainName`), or empty where the phone has not heard it. Null on a phone in one
 * group, where no notification names it.
 */
export const notifiedGroupSchema = z.object({
  id: groupIdSchema,
  name: z.string().max(MAX_GROUP_NAME_LENGTH).nullable(),
})
export type NotifiedGroup = z.infer<typeof notifiedGroupSchema>

/** A call to tell of: whose, which kind, and when it was tapped, with their name. */
export const callAlertSchema = seenCallSchema.extend(alertNameShape)
export type CallAlert = z.infer<typeof callAlertSchema>

/** Turning alerts for one place on or off. */
export const setPlaceAlertInputSchema = z.object({
  placeId: randomIdSchema,
  enabled: z.boolean(),
  /** Turned on while the screen says the relay may then wake this phone, which is agreeing to it. */
  allowWake: z.boolean().optional(),
})
export type SetPlaceAlertInput = z.infer<typeof setPlaceAlertInputSchema>

/** Turning one member's alerts on or off for this person. */
export const setPersonAlertsInputSchema = z.object({
  memberId: memberIdSchema,
  lowBattery: z.boolean(),
  /** After how many hours of silence to tell; null for no gone-quiet alert. */
  quietHours: quietHoursSchema.nullable(),
  stops: z.boolean(),
  /** Whether a stop's alert says where; nothing while `stops` is off. */
  stopNames: z.boolean(),
  /** Turned on while the screen says the relay may then wake this phone, which is agreeing to it. */
  allowWake: z.boolean().optional(),
})
export type SetPersonAlertsInput = z.infer<typeof setPersonAlertsInputSchema>
