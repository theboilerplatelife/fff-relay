import { z } from 'zod'
import { PROTOCOL_VERSION } from '../constants'
import { ownCallSchema } from './call.schema'
import { timestampSchema } from './common.schema'
import {
  groupIdSchema,
  hybridSignedSchema,
  memberIdSchema,
  secretSeedSchema,
} from './crypto.schema'
import { groupNameSchema, mapChoiceSchema } from './group.schema'
import { lookSchema } from './look.schema'
import { displayNameSchema } from './member.schema'
import { groupStateSchema } from './roster.schema'

export const mapProviderTypeSchema = z.enum(['osm', 'google'])
export type MapProviderType = z.infer<typeof mapProviderTypeSchema>

/**
 * This device's private key material: one seed, which its three key pairs are expanded from
 * (`keyBundle`). Never leaves secure storage but in a backup its person makes.
 */
export const deviceIdentitySchema = z.object({
  seed: secretSeedSchema,
})
export type DeviceIdentity = z.infer<typeof deviceIdentitySchema>

/** Which group this device belongs to and how it takes part. */
export const membershipSchema = z.object({
  /**
   * The protocol this membership was made under. A membership saved by a build from before
   * protocol v2 has none, and is not read: its group cannot move over, and the phone starts again
   * (`settleInstall`).
   */
  protocol: z.literal(PROTOCOL_VERSION),
  relayUrl: z.string().url(),
  groupId: groupIdSchema,
  adminId: memberIdSchema,
  memberId: memberIdSchema,
  displayName: displayNameSchema,
  /** How this person's circle looks to the group. Absent on memberships saved before looks. */
  look: lookSchema.optional(),
  sharingPaused: z.boolean(),
  /**
   * Sharing this person had paused was resumed because it was set for them that they cannot
   * pause, and they have not touched the switch since. The pause is theirs: it is put back when
   * that lock is lifted. Absent on a membership saved before, and whenever that is not so.
   */
  resumedByLock: z.literal(true).optional(),
  /**
   * Whose pause this is, while sharing is paused, on a phone in several groups: `everywhere` when
   * only Pause everywhere made it, which turning that off undoes; `both` when the person also
   * paused this group by its own switch, which turning that off leaves paused. Absent on a pause
   * made by the group's own switch alone, on one saved before, and whenever sharing is not paused.
   */
  pausedBy: z.enum(['everywhere', 'both']).optional(),
  /**
   * When this phone last sent the group settings of its own, which carry its lock decisions.
   * Its copy of the settings can be lost while this, in the keychain, is not: a phone that
   * finds no settings of its own in the copy, or older ones than this, sends none until it has
   * them back (`ownLocksMissing`). Kept whether or not it ever decided a lock (`ownLocksNoted`).
   * Absent on a phone that never sent settings, and on a membership saved before this was kept.
   */
  ownLocksAsOf: timestampSchema.optional(),
  /**
   * This person keeps their visits to the group's places on this phone. Absent, as on a
   * membership saved before visits could be shared, they go to whoever may see their location.
   * Kept or not, the last time they arrived at or left a place within the hour is told with
   * their location (`latestMove`).
   */
  visitsPrivate: z.literal(true).optional(),
  /**
   * When this person last turned sharing their visits back on. Earlier ones are never shared as
   * visits; the last arrival or departure within the hour is told whatever this says.
   */
  visitsSharedFrom: timestampSchema.optional(),
  /**
   * Kept as every phone has saved it, always `osm`, and no longer read: which map a phone draws
   * is the group's choice, or this person's own (`mapOverride`).
   */
  mapProvider: mapProviderTypeSchema,
  /**
   * The map this person chose for their own phone, whatever the group chose. Absent, they go by
   * the group's choice (`GroupSettings.map`).
   */
  mapOverride: mapChoiceSchema.optional(),
  /**
   * The group's map as this phone last heard it (`GroupSettings.map`), so that the group's choice
   * is drawn from the moment the app opens, not the usual map until the first sync lands. Absent,
   * the group chose none, or this phone has not heard it yet.
   */
  groupMap: mapChoiceSchema.optional(),
  /**
   * The proof this device joined with, signed with its invite's secret: it shows which invite
   * that was, so that what the admin set on the invite is known to be meant for this member.
   * Absent for the owner.
   */
  admission: hybridSignedSchema.optional(),
  /**
   * When this person last made a backup of this phone (`makeBackupUseCase`), for Settings to say.
   * A phone restored from one keeps the time that backup was made. Absent before the first.
   */
  backedUpAt: timestampSchema.optional(),
  /**
   * When a backup of this phone was last made, whether or not its person then said they kept it
   * (`noteBackupMadeUseCase`): Settings says so where none was kept since, so that a backup made
   * by someone else who had the phone does not go unseen.
   */
  backupMadeAt: timestampSchema.optional(),
  /**
   * When this person was told, once, on the map, that sharing their visits now shares where they
   * stopped and the way they went too. Set when they create or join a group, which tells them as
   * it is; absent on a membership from before, which is told once.
   */
  stopsNoticeAt: timestampSchema.optional(),
  /**
   * The call this person last sent, while it is carried (`CALL_CARRY_MS`); forgotten at the first
   * sync after that, when they pause, or when they send another. Never in a backup.
   */
  call: ownCallSchema.optional(),
})
export type Membership = z.infer<typeof membershipSchema>

/** The last group state this device verified, kept to build boxes and detect rollback. */
export const groupCacheSchema = groupStateSchema
export type GroupCache = z.infer<typeof groupCacheSchema>

export const createGroupInputSchema = z.object({
  relayUrl: z.string().trim().url(),
  groupName: groupNameSchema,
  displayName: displayNameSchema,
})
export type CreateGroupInput = z.infer<typeof createGroupInputSchema>

export const joinGroupInputSchema = z.object({
  inviteLink: z.string().trim().min(1),
  displayName: displayNameSchema,
})
export type JoinGroupInput = z.infer<typeof joinGroupInputSchema>
