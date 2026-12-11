import { z } from 'zod'
import { MAX_GROUPS_PER_PHONE } from '../constants'
import { groupIdSchema } from './crypto.schema'

/**
 * The groups this phone is in, in the order it came into them, and the one on screen. Every group
 * listed is one the phone is in, none is listed twice, at most `MAX_GROUPS_PER_PHONE`, and one is
 * on screen whenever any is listed. It is the phone's own: which memberships exist is decided by
 * it, so it is kept where no backup of another phone can bring it back (the keychain).
 */
export const phoneGroupsSchema = z
  .object({
    ids: z.array(groupIdSchema).max(MAX_GROUPS_PER_PHONE),
    chosen: groupIdSchema.nullable(),
  })
  .refine(({ ids }) => new Set(ids).size === ids.length, 'A group is listed twice.')
  .refine(
    ({ ids, chosen }) => (chosen === null ? ids.length === 0 : ids.includes(chosen)),
    'The group on screen is one of those listed, whenever any is.',
  )
export type PhoneGroups = z.infer<typeof phoneGroupsSchema>

/** A phone in no group. */
export const NO_GROUPS: PhoneGroups = { ids: [], chosen: null }
