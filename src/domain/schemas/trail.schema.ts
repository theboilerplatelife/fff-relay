import { z } from 'zod'
import { MAX_GROUP_MEMBERS } from '../constants'
import { MAX_EPOCH_MINUTES, TRAIL_MAX_LINE_CHARS, TRAIL_MAX_POINTS } from '../where-been.constants'
import { timestampSchema } from './common.schema'
import { groupIdSchema, memberIdSchema } from './crypto.schema'
import { envelopeFields } from './envelope.schema'

/**
 * A point on this phone's own route: where, in ten-thousandths of a degree, when, in seconds
 * since 1970, and 1 where it starts a new line, after a pause or a silence the phone moved in.
 */
export const trailPointSchema = z.tuple([
  z.number().int().min(-900_000).max(900_000),
  z.number().int().min(-1_800_000).max(1_800_000),
  z.number().int().nonnegative(),
  z.union([z.literal(0), z.literal(1)]),
])
export type TrailPoint = z.infer<typeof trailPointSchema>

/**
 * This phone's own route of the last day, oldest first, and what it has sent of it. Kept with its
 * visits, encrypted for its own key, and never sent but sealed for those who may see it.
 */
export const ownTrailSchema = z.object({
  points: z.array(trailPointSchema).max(TRAIL_MAX_POINTS),
  /** The next point kept starts a new line: sharing was paused since the last. */
  breakNext: z.literal(true).optional(),
  /**
   * When the last location sure enough to be a point was recorded, kept as one or not: a silence
   * is measured from it. Absent until there is one.
   */
  fixAt: timestampSchema.optional(),
  /** When this phone last set out to send its route. */
  sentAt: timestampSchema.optional(),
  /** Whom it sealed that one for: a change in who may see it sends it again. */
  sentTo: z.array(memberIdSchema).max(MAX_GROUP_MEMBERS).optional(),
  /** The relay may hold a route from this phone: one it set out to send, and has not removed. */
  held: z.literal(true).optional(),
})
export type OwnTrail = z.infer<typeof ownTrailSchema>

/**
 * A route as a message carries it (`encodeTrail`): `t0`, the first point's time in minutes since
 * 1970, and `line`, each point's step from the one before, in latitude, longitude and minutes, a
 * step back in time starting a new line. Empty when there is no point to tell.
 */
export const trailLineSchema = z.object({
  t0: z.number().int().nonnegative().max(MAX_EPOCH_MINUTES),
  line: z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .max(TRAIL_MAX_LINE_CHARS),
})
export type TrailLine = z.infer<typeof trailLineSchema>

/**
 * A member's route of the last day, sealed for each member who may see their location and kept
 * apart from the boxes every sync returns (`POST /v2/groups/{id}/trails`). `trail` is null from a
 * member who keeps where they have been to themselves: the phones that held it forget it.
 */
export const trailMessageSchema = z.object({
  ...envelopeFields,
  kind: z.literal('trail'),
  body: z.object({ trail: trailLineSchema.nullable() }),
})
export type TrailMessage = z.infer<typeof trailMessageSchema>

/**
 * One other member's route as this phone last read it, and when that was sent. Null where the
 * newest word from them, a route or a location, said they keep where they have been to
 * themselves: no route sent before then is taken again.
 */
export const seenTrailSchema = z.object({
  memberId: memberIdSchema,
  sentAt: timestampSchema,
  trail: trailLineSchema.nullable(),
})
export type SeenTrail = z.infer<typeof seenTrailSchema>

/** The routes of the other members this phone may see, kept on it, encrypted for its own key. */
export const seenTrailsSchema = z.object({
  groupId: groupIdSchema,
  /** When this phone last asked the relay for routes. */
  askedAt: timestampSchema.optional(),
  members: z.array(seenTrailSchema).max(MAX_GROUP_MEMBERS),
})
export type SeenTrails = z.infer<typeof seenTrailsSchema>

export const emptySeenTrails = (groupId: string): SeenTrails => ({ groupId, members: [] })
