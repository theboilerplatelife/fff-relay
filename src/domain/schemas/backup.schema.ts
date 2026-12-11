import { z } from 'zod'
import { MAX_GROUPS_PER_PHONE } from '../constants'
import { timestampSchema } from './common.schema'
import { deviceIdentitySchema, groupCacheSchema, membershipSchema } from './membership.schema'
import { visitStateSchema } from './visit.schema'

/** How many words the passphrase a backup is locked with has, drawn from 2,048: 66 bits. */
export const BACKUP_PASSPHRASE_WORDS = 6

/**
 * The longest backup box read: for each of up to three groups, a membership, the group's signed
 * member list, list of admins and admissions, and this phone's sealed copy of the group's
 * settings. Every member in a list carries their keys, and every admission the keys of an invite
 * and a phone, so a full group's comes to about 480,000 characters, and three full groups' to
 * three times that, which `backup.test.ts` holds to this.
 */
export const MAX_BACKUP_FILE_LENGTH = MAX_GROUPS_PER_PHONE * 512 * 1024

/**
 * The version of the backup file, and of what it holds: version 3, every group the phone is in.
 * Files of version 2 hold one group, and still restore. Files of version 1 were made by builds
 * from before protocol v2, and the group they hold cannot move over to it.
 */
export const BACKUP_VERSION = 3

/** The earliest version of backup this build restores. */
export const EARLIEST_BACKUP_VERSION = 2

/** What is read of a backup file before anything else: its format and version. */
export const backupFormatSchema = z.object({
  format: z.literal('fff-backup'),
  v: z.number().int().positive(),
})

/**
 * What a phone last heeded of its own two locks (`withLockHeard`): since when it was locked, when
 * the decision it heeded was made, and who made it. Settings carrying an older decision change
 * nothing on a phone that holds it, so a relay cannot serve old settings again to set a lock that
 * was lifted. A restored phone that lacked it would take them.
 */
export const lockRecordSchema = visitStateSchema.pick({
  lockedFrom: true,
  lockHeardAt: true,
  lockHeardFrom: true,
  pauseLockedFrom: true,
  pauseHeardAt: true,
  pauseHeardFrom: true,
})
export type LockRecord = z.infer<typeof lockRecordSchema>

/** Bytes as unpadded base64url, of one fixed length or up to a limit. */
const base64Url = (length?: number) =>
  length === undefined
    ? z.string().regex(/^[A-Za-z0-9_-]+$/)
    : z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${String(length)}}$`))

/**
 * scrypt's strength, as the file says it was made: a power of two the app can afford to run
 * again on a phone, and no more, so that a file cannot make a phone work for minutes.
 */
const scryptCostSchema = z
  .number()
  .int()
  .min(2 ** 14)
  .max(2 ** 17)
  .refine((n) => (n & (n - 1)) === 0, 'scrypt cost must be a power of two')

/**
 * A backup file as it is kept, wherever its person keeps it: the box, and how to open it with
 * the passphrase. It says nothing else: not whose it is, nor which group.
 */
export const backupFileSchema = z.object({
  format: z.literal('fff-backup'),
  v: z.union([z.literal(EARLIEST_BACKUP_VERSION), z.literal(BACKUP_VERSION)]),
  kdf: z.object({
    name: z.literal('scrypt'),
    N: scryptCostSchema,
    r: z.literal(8),
    p: z.literal(1),
  }),
  /** 16 bytes. */
  salt: base64Url(22),
  /** 24 bytes, for XChaCha20-Poly1305. */
  nonce: base64Url(32),
  box: base64Url().max(MAX_BACKUP_FILE_LENGTH),
})
export type BackupFile = z.infer<typeof backupFileSchema>

/**
 * What a backup holds, inside the box: this phone's key, and its place in the group, as they were
 * when it was made. Nothing the relay can hand back again: no places, visits or alerts.
 */
const versionSchema = z.number().int().nonnegative()

/**
 * How far the group had got when a backup was made, so that a phone restored from it takes only
 * a group state that the phone holding this one would have taken (`stateToTake`). Without it a
 * relay could hand a restored phone an old member list, still properly signed, or a second one
 * signed at the same version, that lists someone removed since, and the phone would seal its
 * location for them. On a phone that signs member lists or lists of admins, it also holds the
 * highest it had signed, so that the restored phone never signs one of those versions again.
 */
export const backupFloorSchema = z.object({
  /** The group's state this phone held: its signed member list, list of admins and admissions. */
  group: groupCacheSchema,
  /** What this phone last heeded of its own locks (`LockRecord`). */
  locks: lockRecordSchema,
  /**
   * This phone's copy of the group's settings, as stored, sealed for its own key
   * (`settingsAsTheyStand`): so that a restored phone, as this one did, takes no settings older
   * than the newest it had taken, and on a phone that runs the group holds its own. Absent where
   * the phone held none.
   */
  settingsCopy: base64Url().max(MAX_BACKUP_FILE_LENGTH).optional(),
  /** The highest member list this phone had signed, if it signs them. */
  signedRosterVersion: versionSchema.optional(),
  /** The highest list of admins this phone had signed, on the owner's phone. */
  signedCharterVersion: versionSchema.optional(),
})
export type BackupFloor = z.infer<typeof backupFloorSchema>

/** One of the phone's groups in a backup: its place there, and how far the group had got. */
export const backupGroupSchema = z.object({
  membership: membershipSchema,
  floor: backupFloorSchema,
})
export type BackupGroup = z.infer<typeof backupGroupSchema>

/** What a backup of version 3 holds: the seed, and every group the phone was in, once each. */
export const backupContentSchema = z.object({
  v: z.literal(BACKUP_VERSION),
  madeAt: timestampSchema,
  identity: deviceIdentitySchema,
  groups: z
    .array(backupGroupSchema)
    .min(1)
    .max(MAX_GROUPS_PER_PHONE)
    .refine(
      (groups) => new Set(groups.map((g) => g.membership.groupId)).size === groups.length,
      'A group is in the backup twice.',
    ),
})
export type BackupContent = z.infer<typeof backupContentSchema>

/** What a backup of version 2 holds: the seed and one group, read as version 3 has it. */
const backupContentV2Schema = z
  .object({
    v: z.literal(EARLIEST_BACKUP_VERSION),
    madeAt: timestampSchema,
    identity: deviceIdentitySchema,
    membership: membershipSchema,
    floor: backupFloorSchema,
  })
  .transform(
    ({ madeAt, identity, membership, floor }): BackupContent => ({
      v: BACKUP_VERSION,
      madeAt,
      identity,
      groups: [{ membership, floor }],
    }),
  )

/** What a backup of either version this build restores holds, as version 3 has it. */
export const restorableBackupSchema = z.union([backupContentSchema, backupContentV2Schema])
