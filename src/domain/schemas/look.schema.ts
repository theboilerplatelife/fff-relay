import { z } from 'zod'
import { memberIdSchema } from './crypto.schema'
import { photoIdSchema } from './photo.schema'

/**
 * A colour for a person's circle, by name, such as "teal". The app maps names to its own
 * palette; only the format is checked here, so a newer app can add colours and an older one
 * shows a colour it does not know as the person's automatic one.
 */
export const colorKeySchema = z.string().regex(/^[a-z]{1,16}$/)

/**
 * One emoji for a person's circle, such as a pet or a ball: pictographs, with their skin tone,
 * joiner and presentation marks, and nothing else, so no words can be put on someone's circle.
 */
export const emojiSchema = z
  .string()
  .regex(/^(?=.*\p{Extended_Pictographic})[\p{Extended_Pictographic}\p{Emoji_Modifier}‍️]{1,16}$/u)

/**
 * How a person's circle looks: a colour, an emoji instead of their initials, or neither, and
 * the id of a photo of their own, which covers the circle. The photo travels on its own and is
 * fetched only when this id changes.
 */
export const lookSchema = z.object({
  color: colorKeySchema.optional(),
  emoji: emojiSchema.optional(),
  photo: photoIdSchema.optional(),
})
export type Look = z.infer<typeof lookSchema>

/**
 * The look the admin gives a member, which wins over the member's own, part by part. An emoji
 * of null pins the member's initials: their own emoji is not shown, so nobody can wear another
 * member's picture in place of the initials of the name the admin gave them. Any emoji choice
 * of the admin's, initials included, also hides the member's own photo.
 */
export const givenLookSchema = z.object({
  color: colorKeySchema.optional(),
  emoji: emojiSchema.nullable().optional(),
})
export type GivenLook = z.infer<typeof givenLookSchema>

export const memberLookSchema = givenLookSchema.extend({ id: memberIdSchema })
export type MemberLook = z.infer<typeof memberLookSchema>

/** Admin only: gives a member a look, or with null goes back to their own. */
export const setMemberLookInputSchema = z.object({
  memberId: memberIdSchema,
  look: givenLookSchema.nullable(),
})
