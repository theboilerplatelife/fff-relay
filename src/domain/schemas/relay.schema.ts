import { z } from 'zod'
import {
  MAX_CIPHERTEXT_LENGTH,
  MAX_GROUP_MEMBERS,
  MAX_HELD_PAIR_KEYS,
  MAX_PAIR_KEY_CIPHERTEXT_LENGTH,
  PROTOCOL_VERSION,
} from '../constants'
import { MAX_TRAIL_CIPHERTEXT_LENGTH } from '../where-been.constants'
import { timestampSchema } from './common.schema'
import {
  ciphertextSchema,
  hybridSignedSchema,
  longCiphertextSchema,
  memberIdSchema,
  signedRosterSchema,
} from './crypto.schema'
import { heldBoxesSchema, unchangedBoxesSchema } from './held-box.schema'
import { messageKindSchema } from './message.schema'
import type { MessageKind } from './message.schema'
import { keyIdSchema } from './pair-key.schema'
import { pushServiceSchema } from './push.schema'
import { groupStateSchema } from './roster.schema'

/** Identifies a version of a group's membership so unchanged state is not re-sent. */
const stateTagSchema = z.string().min(1).max(32)

/**
 * A sealed box for one member: sealed with the pair key the sender keeps for them, whose id it
 * names (`sealBoxes`), so the recipient knows which key opens it.
 */
export const boxSchema = z.object({
  to: memberIdSchema,
  keyId: keyIdSchema,
  ciphertext: ciphertextSchema,
})
export type Box = z.infer<typeof boxSchema>

/**
 * Whether a box of this kind may be as long as it is: the settings up to
 * `MAX_SETTINGS_CIPHERTEXT_LENGTH`, anything else up to `MAX_CIPHERTEXT_LENGTH`.
 */
const fitsItsKind = (kind: MessageKind, ciphertext: string) =>
  kind === 'geofences' || ciphertext.length <= MAX_CIPHERTEXT_LENGTH
const TOO_LONG = { message: 'Only the settings may be this long' }

export const outgoingSchema = z
  .object({
    kind: messageKindSchema,
    boxes: z
      .array(z.object({ to: memberIdSchema, keyId: keyIdSchema, ciphertext: longCiphertextSchema }))
      .max(MAX_GROUP_MEMBERS),
  })
  .refine((o) => o.boxes.every((box) => fitsItsKind(o.kind, box.ciphertext)), TOO_LONG)
export type Outgoing = z.infer<typeof outgoingSchema>

/** One round trip: publish this device's boxes and collect everyone else's. */
export const syncRequestSchema = z.object({
  have: stateTagSchema.nullable(),
  put: z.array(outgoingSchema).max(messageKindSchema.options.length),
  drop: z.array(messageKindSchema).max(messageKindSchema.options.length),
  /**
   * This sync is a report from the phone's background location task, which makes one about once
   * a minute: the relay then leaves that phone asleep for `WAKE_SKIP_AFTER_REPORT_MS`, as it is
   * syncing by itself. Left out of every other sync, and by builds from before it, which a relay
   * wakes as ever; a relay from before it drops it.
   */
  reporting: z.literal(true).optional(),
  held: heldBoxesSchema,
})
export type SyncRequest = z.infer<typeof syncRequestSchema>

export const inboxItemSchema = z
  .object({
    kind: messageKindSchema,
    from: memberIdSchema,
    keyId: keyIdSchema,
    ciphertext: longCiphertextSchema,
    writtenAt: timestampSchema,
  })
  .refine((item) => fitsItsKind(item.kind, item.ciphertext), TOO_LONG)
export type InboxItem = z.infer<typeof inboxItemSchema>

export const syncResponseSchema = z.object({
  have: stateTagSchema,
  group: groupStateSchema.nullable(),
  inbox: z.array(inboxItemSchema),
  /** The push services this relay can wake phones through. Absent from a relay that wakes none. */
  push: z.array(pushServiceSchema).max(pushServiceSchema.options.length).optional(),
  /**
   * True from a relay without push access of its own that passes sealed push tokens on to FFF's
   * forwarder (`forwardedPushTokenSchema`). Absent from one that does not, and from relays built
   * before forwarding; builds of the app from before it ignore it, as they do any field they do
   * not know.
   */
  forwards: z.boolean().optional(),
  /**
   * True from a relay that keeps routes (`POST /v2/groups/{id}/trails`). Absent from relays built
   * before it, which a phone then never asks; builds of the app from before it ignore it.
   */
  trails: z.boolean().optional(),
  unchanged: unchangedBoxesSchema,
})
export type SyncResponse = z.infer<typeof syncResponseSchema>

/**
 * Sends this device's photo or asks for others'. `put` is the photo sealed for each other
 * member, or null to remove it; left out, the stored one stays. `want` names the members whose
 * photo the caller lacks.
 */
export const photoRequestSchema = z.object({
  put: z.array(boxSchema).max(MAX_GROUP_MEMBERS).nullable().optional(),
  want: z.array(memberIdSchema).max(MAX_GROUP_MEMBERS),
})
export type PhotoRequest = z.infer<typeof photoRequestSchema>

/** A photo box sealed for the caller, from a member it asked for. */
export const photoItemSchema = z.object({
  from: memberIdSchema,
  keyId: keyIdSchema,
  ciphertext: ciphertextSchema,
  writtenAt: timestampSchema,
})
export type PhotoItem = z.infer<typeof photoItemSchema>

export const photoResponseSchema = z.object({
  photos: z.array(photoItemSchema).max(MAX_GROUP_MEMBERS),
})
export type PhotoResponse = z.infer<typeof photoResponseSchema>

/** A sealed route box, held to `MAX_TRAIL_CIPHERTEXT_LENGTH`. */
const trailCiphertextSchema = ciphertextSchema.max(MAX_TRAIL_CIPHERTEXT_LENGTH)

/**
 * Sends this device's route of the last day or asks for others'. `put` is the route sealed for
 * each member who may see this device's location, or null to remove it; left out, the stored one
 * stays. `want` names the members whose route the caller asks for. The relay keeps the latest
 * from each member apart from the boxes every sync returns.
 */
export const trailRequestSchema = z.object({
  put: z
    .array(z.object({ to: memberIdSchema, keyId: keyIdSchema, ciphertext: trailCiphertextSchema }))
    .max(MAX_GROUP_MEMBERS)
    .nullable()
    .optional(),
  want: z.array(memberIdSchema).max(MAX_GROUP_MEMBERS),
})
export type TrailRequest = z.infer<typeof trailRequestSchema>

/** A route box sealed for the caller, from a member it asked for. */
export const trailItemSchema = z.object({
  from: memberIdSchema,
  keyId: keyIdSchema,
  ciphertext: trailCiphertextSchema,
  writtenAt: timestampSchema,
})
export type TrailItem = z.infer<typeof trailItemSchema>

export const trailResponseSchema = z.object({
  trails: z.array(trailItemSchema).max(MAX_GROUP_MEMBERS),
})
export type TrailResponse = z.infer<typeof trailResponseSchema>

/** A sealed pair-key message (`pairKeyMessageSchema`), held to `MAX_PAIR_KEY_CIPHERTEXT_LENGTH`. */
const pairKeyCiphertextSchema = ciphertextSchema.max(MAX_PAIR_KEY_CIPHERTEXT_LENGTH)

/** The most pair-key messages one request asks for: every key kept from every other member. */
const MAX_PAIR_KEYS_ASKED = MAX_HELD_PAIR_KEYS * MAX_GROUP_MEMBERS

/**
 * Sends the pair-key messages this device made, each sealed for its one recipient and named by
 * the key it carries, and asks for the ones other members sent it: each by its sender and the id
 * of the key a box said it was sealed with. The relay keeps the latest from each sender to each
 * recipient, and the one before it, apart from the boxes every sync returns.
 */
export const pairKeyRequestSchema = z.object({
  put: z
    .array(
      z.object({ to: memberIdSchema, keyId: keyIdSchema, ciphertext: pairKeyCiphertextSchema }),
    )
    .max(MAX_GROUP_MEMBERS),
  want: z.array(z.object({ from: memberIdSchema, keyId: keyIdSchema })).max(MAX_PAIR_KEYS_ASKED),
})
export type PairKeyRequest = z.infer<typeof pairKeyRequestSchema>

/** A pair-key message sealed for the caller, from a member it asked for. */
export const pairKeyItemSchema = z.object({
  from: memberIdSchema,
  keyId: keyIdSchema,
  ciphertext: pairKeyCiphertextSchema,
  writtenAt: timestampSchema,
})
export type PairKeyItem = z.infer<typeof pairKeyItemSchema>

export const pairKeyResponseSchema = z.object({
  pairKeys: z.array(pairKeyItemSchema).max(MAX_PAIR_KEYS_ASKED),
})
export type PairKeyResponse = z.infer<typeof pairKeyResponseSchema>

/**
 * A new member list for a group. With it can come a new list of admins from the owner, which the
 * member list is then signed under: the two are stored together or not at all, since neither is
 * good without the other.
 */
export const rosterRequestSchema = z.object({
  roster: signedRosterSchema,
  charter: hybridSignedSchema.optional(),
})
export type RosterRequest = z.infer<typeof rosterRequestSchema>

export const joinRequestSchema = z.object({ admission: hybridSignedSchema })
export type JoinRequest = z.infer<typeof joinRequestSchema>

export const groupStateResponseSchema = z.object({
  have: stateTagSchema,
  group: groupStateSchema,
})
export type GroupStateResponse = z.infer<typeof groupStateResponseSchema>

export const acknowledgedResponseSchema = z.object({ ok: z.literal(true) })

export const healthResponseSchema = z.object({
  ok: z.literal(true),
  protocol: z.literal(PROTOCOL_VERSION),
})

export const relayErrorCodeSchema = z.enum([
  'bad_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'relay_full',
  'group_full',
  'invite_invalid',
  'invite_expired',
  'invite_used',
  'stale_roster',
  'not_a_member',
  // A request in a protocol this relay no longer speaks: the phone needs a newer build of FFF.
  'update_required',
  'internal',
])
export type RelayErrorCode = z.infer<typeof relayErrorCodeSchema>

export const errorResponseSchema = z.object({
  code: relayErrorCodeSchema,
  error: z.string(),
})
export type ErrorResponse = z.infer<typeof errorResponseSchema>
