import { z } from 'zod'
import {
  MAX_GROUP_MEMBERS,
  MAX_PENDING_INVITES,
  PROTOCOL_VERSION,
  ROSTER_WITH_ADMINS,
} from '../constants'
import { timestampSchema } from './common.schema'
import {
  groupIdSchema,
  hybridSignedSchema,
  inviteIdSchema,
  keyBundleSchema,
  memberIdSchema,
  signedRosterSchema,
  signingKeysSchema,
} from './crypto.schema'

/** Whose location a member is allowed to see: everyone, or an explicit list. */
export const canSeeSchema = z.union([
  z.literal('everyone'),
  z.array(memberIdSchema).max(MAX_GROUP_MEMBERS),
])
export type CanSee = z.infer<typeof canSeeSchema>

/**
 * A member: their id, their phone's three public keys, and whose location they may see. The id
 * is the keys' fingerprint, and no device or relay takes a member list where one is not
 * (`verifyGroupState`): the keys a box is sealed to, and a signature checked with, are the ones
 * the id stands for.
 */
export const rosterMemberSchema = z.object({
  id: memberIdSchema,
  keys: keyBundleSchema,
  canSee: canSeeSchema,
})
export type RosterMember = z.infer<typeof rosterMemberSchema>

/**
 * An open invitation: whoever holds the seed whose signing keys fingerprint to `id` may admit one
 * device. Its keys are not in the list: the admission made with it carries them.
 */
export const rosterInviteSchema = z.object({
  id: inviteIdSchema,
  expiresAt: timestampSchema,
  canSee: canSeeSchema,
})
export type RosterInvite = z.infer<typeof rosterInviteSchema>

function hasUniqueIds(members: readonly RosterMember[]): boolean {
  return new Set(members.map((m) => m.id)).size === members.length
}

/**
 * A roster's version. The admin's device also keeps the highest one it has signed, so that it
 * never signs two different rosters at one version.
 */
export const rosterVersionSchema = z.number().int().positive()

const rosterFields = {
  groupId: groupIdSchema,
  version: rosterVersionSchema,
  /** The group's owner: the device that created it, whose key every member pinned on joining. */
  adminId: memberIdSchema,
  issuedAt: timestampSchema,
  members: z.array(rosterMemberSchema).min(1).max(MAX_GROUP_MEMBERS),
  invites: z.array(rosterInviteSchema).max(MAX_PENDING_INVITES),
}

/**
 * The member list. The relay cannot alter it. In a group with no admins beside its owner it is
 * signed by the owner's device and says so by its `v`. Every member in it carries their keys. Once the owner has signed a list of admins
 * (`charterSchema`) it names its signer, the owner or one of those admins, and which version of
 * that list it was signed under, and it is good only beside that one: an admin's member lists
 * fall with the list of admins that let them sign. How one state follows another is
 * `mayReplaceState`.
 */
export const rosterSchema = z
  .union([
    z.object({ v: z.literal(PROTOCOL_VERSION), ...rosterFields }),
    z.object({
      v: z.literal(ROSTER_WITH_ADMINS),
      ...rosterFields,
      signerId: memberIdSchema,
      charterVersion: rosterVersionSchema,
    }),
  ])
  .refine((r) => hasUniqueIds(r.members), { message: 'Roster members must be unique' })
  .refine((r) => r.members.some((m) => m.id === r.adminId), {
    message: 'Roster must include its admin',
  })
export type Roster = z.infer<typeof rosterSchema>

/** Whose device signed this member list. */
export function signerOf(roster: Roster): Roster['adminId'] {
  return roster.v === ROSTER_WITH_ADMINS ? roster.signerId : roster.adminId
}

/** The version of the owner's list of admins this member list was signed under: 0 with none. */
export function charterVersionOf(roster: Roster): number {
  return roster.v === ROSTER_WITH_ADMINS ? roster.charterVersion : 0
}

/**
 * Who the group's admins are, signed by the owner's device and by nobody else: an admin can do
 * what the owner can with the member list, but cannot name or un-name an admin. Its version only
 * rises, so an admin the owner has removed cannot bring back the list that named them.
 *
 * It names the admins and says nothing else of them. The relay reads it, as it reads the member
 * list, to check what an admin signs; what each admin may do with locks is not its business, and
 * travels sealed with the owner's settings.
 *
 * It also says whom the owner can see (`ownerCanSee`), which only the owner may change. Said here,
 * where nobody else signs, every member list under it must say the same of the owner
 * (`isTrustedRoster`). A phone could not tell an admin's change from the owner's by comparing
 * with the member list it held before: it may have missed the one in between.
 *
 * `basedOn` is the version of the member list the owner's phone held when it signed this: the
 * newest it knew. Member lists under this list of admins come after that one, and no more than
 * `MAX_ROSTERS_PER_CHARTER` after it. A device or relay holding a later member list than
 * `basedOn` knows the owner had not read it, and does not take this list of admins.
 */
export const charterSchema = z
  .object({
    v: z.literal(ROSTER_WITH_ADMINS),
    groupId: groupIdSchema,
    version: rosterVersionSchema,
    basedOn: rosterVersionSchema,
    ownerId: memberIdSchema,
    issuedAt: timestampSchema,
    admins: z.array(memberIdSchema).max(MAX_GROUP_MEMBERS),
    // Required: no build that names admins has shipped, and no relay keeps a list of admins yet,
    // so there is none without it to read.
    ownerCanSee: canSeeSchema,
  })
  .refine((c) => new Set(c.admins).size === c.admins.length, {
    message: 'Charter admins must be unique',
  })
  .refine((c) => !c.admins.includes(c.ownerId), {
    message: 'The owner is not one of the admins they name',
  })
export type Charter = z.infer<typeof charterSchema>

/**
 * Proof, signed with an invite's secret, that a device was let in by that invite. It carries the
 * invite's two signing keys, which it is checked with and which must fingerprint to `inviteId`,
 * and the joining phone's three public keys, which must fingerprint to `memberId`
 * (`openAdmission`): until the owner or an admin writes them into the member list, these are the
 * keys the group seals to that member, and checks what they sign with.
 */
export const admissionSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  groupId: groupIdSchema,
  inviteId: inviteIdSchema,
  inviteKeys: signingKeysSchema,
  memberId: memberIdSchema,
  keys: keyBundleSchema,
  admittedAt: timestampSchema,
})
export type Admission = z.infer<typeof admissionSchema>

/**
 * What the relay stores and serves for a group's membership: every part signed with Ed25519 and
 * ML-DSA-65 together.
 */
export const groupStateSchema = z.object({
  roster: signedRosterSchema,
  admissions: z.array(hybridSignedSchema).max(MAX_PENDING_INVITES),
  /** The owner's list of admins, once they have named one. */
  charter: hybridSignedSchema.optional(),
})
export type GroupState = z.infer<typeof groupStateSchema>
