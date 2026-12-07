import { z } from 'zod'
import { MAX_GROUP_MEMBERS, MAX_HELD_PAIR_KEYS, PROTOCOL_VERSION } from '../constants'
import { timestampSchema } from './common.schema'
import { groupIdSchema, memberIdSchema, pairKeySchema, randomIdSchema } from './crypto.schema'

/** Names one pair key, so that a box can say which key it was sealed with: 16 random bytes. */
export const keyIdSchema = randomIdSchema
export type KeyId = z.infer<typeof keyIdSchema>

/** A pair key and its id: what a box is sealed with, and opened with. */
export const sealingKeySchema = z.object({ keyId: keyIdSchema, key: pairKeySchema })
export type SealingKey = z.infer<typeof sealingKeySchema>

/** A pair key as a phone keeps it: with when the phone that made it made it. */
export const heldPairKeySchema = sealingKeySchema.extend({ issuedAt: timestampSchema })
export type HeldPairKey = z.infer<typeof heldPairKeySchema>

/**
 * What one phone sends another once, so that the two can seal boxes for each other cheaply: a
 * random key, its id, and when it was made, for the one member `to` in the group, from the member
 * `from`. Signed with both of the sender's signatures (`signHybrid`, `pairKey`) and sealed with
 * X-Wing to the recipient's keys (`sealHybrid`), so only the recipient can read it and only the
 * sender can have written it (`openPairKeyMessage`).
 */
export const pairKeyMessageSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  groupId: groupIdSchema,
  from: memberIdSchema,
  to: memberIdSchema,
  keyId: keyIdSchema,
  key: pairKeySchema,
  issuedAt: timestampSchema,
})
export type PairKeyMessage = z.infer<typeof pairKeyMessageSchema>

/**
 * The key this phone seals with for one other member, and whether everything it keeps on the
 * relay for them (their name and look, the settings) has been sealed again under it since it was
 * made (`resealed`): until it has, the next sync sends it all again.
 */
export const outgoingPairKeySchema = heldPairKeySchema.extend({ resealed: z.boolean() })
export type OutgoingPairKey = z.infer<typeof outgoingPairKeySchema>

const fitsGroup = (keys: Readonly<Record<string, unknown>>) =>
  Object.keys(keys).length <= MAX_GROUP_MEMBERS

/**
 * The pair keys a phone keeps for its group, stored encrypted for its own key (`pairKeyStore`):
 * the one it seals with for each other member (`out`), and the ones each other member seals with
 * for it, newest first (`in`). None are kept for anyone no longer in the group.
 */
export const pairKeyStoreSchema = z.object({
  groupId: groupIdSchema,
  out: z.record(memberIdSchema, outgoingPairKeySchema).refine(fitsGroup),
  in: z
    .record(memberIdSchema, z.array(heldPairKeySchema).max(MAX_HELD_PAIR_KEYS))
    .refine(fitsGroup),
})
export type PairKeyStore = z.infer<typeof pairKeyStoreSchema>
