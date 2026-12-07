import { z } from 'zod'
import { timestampSchema } from './common.schema'
import { groupIdSchema, memberIdSchema, secretSeedSchema } from './crypto.schema'

/** Everything a new device needs to join. Carried only in the invite link, never sent to the relay. */
export const inviteSchema = z.object({
  relayUrl: z.string().url(),
  groupId: groupIdSchema,
  /** The owner's member id, the fingerprint of their keys, which the joining device pins. */
  adminId: memberIdSchema,
  /** The seed of the invite's two signing keys, which sign the admission. */
  inviteSeed: secretSeedSchema,
  expiresAt: timestampSchema,
  /**
   * The version of the owner's list of admins when the invite was made, in a group that has one.
   * The joining device takes no older list: it has seen none of its own yet, and an admin the
   * owner removed before inviting could otherwise be served to it as still an admin. A link
   * carries it as text.
   */
  charterVersion: z.coerce.number().int().positive().optional(),
  /**
   * The version of the member list the invite was written into, in a group with a list of
   * admins. The joining device takes that list or a later one, never an earlier: it holds no
   * list of its own to tell an old one by.
   */
  rosterVersion: z.coerce.number().int().positive().optional(),
})
export type Invite = z.infer<typeof inviteSchema>
