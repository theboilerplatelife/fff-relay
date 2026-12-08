import { z } from 'zod'
import { MAX_GEOFENCES, MAX_GROUP_MEMBERS, MAX_WATCHED_PLACES } from '../constants'
import { coordinatesSchema, timestampSchema } from './common.schema'
import { memberIdSchema, randomIdSchema } from './crypto.schema'
import { geofenceEventSchema } from './geofence.schema'
import { displayNameSchema } from './member.schema'

const placeIdsSchema = z.array(randomIdSchema).max(MAX_GEOFENCES)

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
})
export type AlertState = z.infer<typeof alertStateSchema>

export const EMPTY_ALERT_STATE: AlertState = { places: [], presence: [] }

/** An arrival or departure ready to show: the event plus the member's name, if known. */
export const placeAlertSchema = geofenceEventSchema.extend({
  memberName: displayNameSchema.nullable(),
  /**
   * Whether `memberName` is one the admin approved or gave, or the admin's own. A name the member
   * chose that the admin has not yet approved is shown as such, since anyone could choose it.
   */
  nameApproved: z.boolean(),
})
export type PlaceAlert = z.infer<typeof placeAlertSchema>

/** Turning alerts for one place on or off. */
export const setPlaceAlertInputSchema = z.object({
  placeId: randomIdSchema,
  enabled: z.boolean(),
  /** Turned on while the screen says the relay may then wake this phone, which is agreeing to it. */
  allowWake: z.boolean().optional(),
})
export type SetPlaceAlertInput = z.infer<typeof setPlaceAlertInputSchema>
