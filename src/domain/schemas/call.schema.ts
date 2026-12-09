import { z } from 'zod'
import { MAX_GROUP_MEMBERS } from '../constants'
import { timestampSchema } from './common.schema'
import { memberIdSchema, randomIdSchema } from './crypto.schema'
import { batterySchema, locationSchema } from './location.schema'

/**
 * A call as a location message carries it: its id, its kind (0 "I'm OK", 1 "I need help", 2 taken
 * back), and when it was tapped, or taken back, in seconds since 1970. Short, like `move`, because
 * every report carries it for an hour. Any kind up to 255 reads, so a kind added later costs an
 * older build nothing: one it does not know is ignored (`callOf`), and the location still read.
 */
export const sharedCallSchema = z.tuple([
  randomIdSchema,
  z.number().int().min(0).max(255),
  z.number().int().nonnegative(),
])
export type SharedCall = z.infer<typeof sharedCallSchema>

/** What a person can send: that they are OK, or that they need help. */
export const callKindSchema = z.enum(['ok', 'help'])
export type CallKind = z.infer<typeof callKindSchema>

/**
 * The call this phone's person sent, kept with the membership for the hour it is carried
 * (`CALL_CARRY_MS`): a random id, which of the two, when it was tapped, when it was taken back if
 * it was, and, for one sent while sharing is paused, the one location sent with it. Never in a
 * backup.
 */
export const ownCallSchema = z.object({
  id: randomIdSchema,
  kind: callKindSchema,
  at: timestampSchema,
  backAt: timestampSchema.optional(),
  spot: locationSchema.optional(),
})
export type OwnCall = z.infer<typeof ownCallSchema>

/** A call as a phone reads it: for help, OK, or taken back. */
export const heardCallKindSchema = z.enum(['help', 'ok', 'back'])
export type HeardCallKind = z.infer<typeof heardCallKindSchema>

/** A call another member's latest location carries: its id, kind, and when. */
export const memberCallSchema = z.object({
  id: randomIdSchema,
  kind: heardCallKindSchema,
  at: timestampSchema,
})
export type MemberCall = z.infer<typeof memberCallSchema>

/** The latest call this phone read from one member: whose, its id, which kind, when; never where. */
export const seenCallSchema = memberCallSchema.extend({ from: memberIdSchema })
export type SeenCall = z.infer<typeof seenCallSchema>

/**
 * What this phone keeps for calls, in its alert state: whether its person lets calls wake it,
 * whether they have been asked, and the latest call read from each member it may see, each kept
 * for `LOCATION_RETENTION_HOURS`, so that none is told twice. Kept whether or not any alert is on.
 */
export const callsStateSchema = z.object({
  wake: z.literal(true).optional(),
  asked: z.literal(true).optional(),
  seen: z.array(seenCallSchema).max(MAX_GROUP_MEMBERS).optional(),
})
export type CallsState = z.infer<typeof callsStateSchema>

/**
 * Sending a call: which, where this phone is now (null without a fix), its battery, and whether
 * its person, with sharing paused, confirmed sharing where they are with it.
 */
export const sendCallInputSchema = z.object({
  kind: callKindSchema,
  location: locationSchema.nullable(),
  battery: batterySchema.nullable().optional(),
  sharePaused: z.boolean(),
})
export type SendCallInput = z.infer<typeof sendCallInputSchema>
