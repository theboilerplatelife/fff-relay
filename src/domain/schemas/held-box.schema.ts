import { z } from 'zod'
import { MAX_GROUP_MEMBERS } from '../constants'
import { memberIdSchema } from './crypto.schema'
import { messageKindSchema } from './message.schema'

/**
 * The kinds of box a phone may say it still holds: those that seldom change, a member's name and
 * look and the group's settings. A location is always handed over.
 */
const heldKindSchema = messageKindSchema.extract(['profile', 'geofences'])
/** The most boxes of those kinds one phone can be sent: one of each from every member. */
const MAX_HELD_BOXES = heldKindSchema.options.length * MAX_GROUP_MEMBERS

/** Which box is meant, among those the relay keeps for one phone: whose, and what it is. */
const boxNameSchema = z.object({ from: memberIdSchema, kind: heldKindSchema })
export type BoxName = z.infer<typeof boxNameSchema>

const BOX_MARK_LENGTH = 32

/**
 * What tells one sealed box from any other: the end of its ciphertext, which holds the
 * authentication tag. Every box is sealed with a nonce of its own, so no two end alike, even with
 * the same contents, or written at the same moment, as their times could be.
 */
export const boxMark = (ciphertext: string) => ciphertext.slice(-BOX_MARK_LENGTH)

/**
 * A box a phone holds from an earlier sync, named so that the relay need not send it again: whose
 * and what, and its mark (`boxMark`).
 */
export const heldBoxSchema = boxNameSchema.extend({
  mark: z.string().min(1).max(BOX_MARK_LENGTH),
})
export type HeldBox = z.infer<typeof heldBoxSchema>

/**
 * What a sync says it holds. Left out by a phone that holds none, as when the app has just
 * started, and by builds from before it; a relay from before it drops it, and sends everything.
 */
export const heldBoxesSchema = z.array(heldBoxSchema).max(MAX_HELD_BOXES).optional()

/**
 * Which of those the relay still keeps just as named, and so left out of the inbox. A box named
 * by the phone and neither here nor in the inbox is no longer there. Absent where there are none.
 */
export const unchangedBoxesSchema = z.array(boxNameSchema).max(MAX_HELD_BOXES).optional()
