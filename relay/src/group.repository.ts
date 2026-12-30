import { z } from 'zod'
import {
  keyIdSchema,
  longCiphertextSchema,
  groupStateSchema,
  memberIdSchema,
  messageKindSchema,
  timestampSchema,
  verifyGroupState,
} from '@domain/index'
import type { GroupId, GroupState, MemberId, VerifiedGroup } from '@domain/index'
import { protocolVerifier } from '@infrastructure/crypto/verify'
import { fail } from './errors'
import { memberKey, purgeMembers, readStored } from './member-records'
import type { RelayStore } from './store'

const GROUP_PREFIX = 'group/'

/**
 * A group as the relay keeps it. A record a relay on protocol v1 stored does not read as one:
 * its member list carries no ML-DSA-65 signature. Such a record is never served, as if there were
 * none (`findGroup`), and the next look for idle groups removes it with everything held for that
 * group (`removeIdleGroups`).
 */
const groupRecordSchema = groupStateSchema.extend({
  adminId: memberIdSchema,
  createdAt: timestampSchema,
  /**
   * The last day a member's phone connected: a date and no time (`noteGroupUsed`). Absent on a
   * record stored before the relay kept it.
   */
  lastUsedOn: z.iso.date().optional(),
})
export type GroupRecord = z.infer<typeof groupRecordSchema>

// A stored box may be as long as the longest there is, the settings: what each kind may be is
// checked when it is put (`syncRequestSchema`). Each names the pair key it was sealed with.
const outboxEntrySchema = z.object({
  writtenAt: timestampSchema,
  expiresAt: timestampSchema.nullable(),
  /**
   * On a location only: when its phone last put one as a report from its background task
   * (`reporting`). Carried through later puts only while it can still keep that phone asleep
   * (`WAKE_SKIP_AFTER_REPORT_MS`), and gone with the location. Absent on entries stored before it
   * was, and from phones that never said so.
   */
  reportedAt: timestampSchema.optional(),
  boxes: z.record(
    memberIdSchema,
    z.object({ keyId: keyIdSchema, ciphertext: longCiphertextSchema }),
  ),
})

/** One member's published boxes, by kind. Each box is ciphertext for one recipient. */
const outboxSchema = z.partialRecord(messageKindSchema, outboxEntrySchema)
export type Outbox = z.infer<typeof outboxSchema>

export interface LoadedGroup {
  readonly record: GroupRecord
  readonly verified: VerifiedGroup
  /** A mark of the record as it was read: `saveGroup` writes only if it is still that one. */
  readonly mark: string | null
}

const outboxKey = (groupId: GroupId, memberId: MemberId) => memberKey('outbox', groupId, memberId)

export function stateOf(record: GroupRecord): GroupState {
  const { roster, admissions, charter } = record
  return { roster, admissions, ...(charter ? { charter } : {}) }
}

export async function countGroups(store: RelayStore): Promise<number> {
  return (await store.list(GROUP_PREFIX)).length
}

/** The id of every group the relay holds. */
export async function listGroupIds(store: RelayStore): Promise<GroupId[]> {
  const keys = await store.list(GROUP_PREFIX)
  return keys.map((key) => key.slice(GROUP_PREFIX.length) as GroupId)
}

/** A stored record that does not read as a group's: one a relay on protocol v1 left. */
export const UNREADABLE = 'unreadable'

/** A stored text as a group's record, or `UNREADABLE`. */
const parseRecord = (raw: string): GroupRecord | typeof UNREADABLE =>
  readStored(groupRecordSchema, raw) ?? UNREADABLE

/**
 * A group's record as stored, without checking its signatures: for looking at when it was last
 * used. Null when there is none; `UNREADABLE` when there is one that does not read.
 */
export async function readGroupRecord(
  store: RelayStore,
  groupId: GroupId,
): Promise<GroupRecord | typeof UNREADABLE | null> {
  const raw = await store.get(`${GROUP_PREFIX}${groupId}`)
  return raw === null ? null : parseRecord(raw)
}

/**
 * A group as stored, checked as every phone checks it. Null when there is none, and when what is
 * stored does not read or no longer checks out: it is served to nobody.
 */
export async function findGroup(store: RelayStore, groupId: GroupId): Promise<LoadedGroup | null> {
  const { value: raw, mark } = await store.read(`${GROUP_PREFIX}${groupId}`)
  if (raw === null) return null
  const record = parseRecord(raw)
  if (record === UNREADABLE) return null
  const verified = verifyGroupState(stateOf(record), record.adminId, protocolVerifier, 0)
  return verified ? { record, verified, mark } : null
}

export async function requireGroup(store: RelayStore, groupId: GroupId): Promise<LoadedGroup> {
  return (await findGroup(store, groupId)) ?? fail(404, 'not_found', 'No such group')
}

/**
 * Stores a group's record in place of the one `mark` was read with (null: where there was none),
 * and says whether it did. False means another request changed the group in between: this one
 * checked itself against a record that is no longer there, and has stored nothing. With several
 * devices able to sign a member list, a request that read the group before the owner removed an
 * admin could otherwise write after it, and put that admin back.
 */
export function saveGroup(
  store: RelayStore,
  groupId: GroupId,
  record: GroupRecord,
  mark: string | null,
): Promise<boolean> {
  return store.setIfUnchanged(`${GROUP_PREFIX}${groupId}`, JSON.stringify(record), mark)
}

export async function loadOutbox(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
): Promise<Outbox> {
  const raw = await store.get(outboxKey(groupId, memberId))
  return raw === null ? {} : outboxSchema.parse(JSON.parse(raw))
}

export async function saveOutbox(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
  outbox: Outbox,
): Promise<void> {
  const key = outboxKey(groupId, memberId)
  if (Object.keys(outbox).length === 0) await store.delete(key)
  else await store.set(key, JSON.stringify(outbox))
}

/** `outbox` without the boxes that have expired by `now`. */
export function withoutExpired(outbox: Outbox, now: Date): Outbox {
  const live = Object.entries(outbox).filter(
    ([, entry]) => entry.expiresAt === null || Date.parse(entry.expiresAt) > now.getTime(),
  )
  return Object.fromEntries(live)
}

/**
 * Removes the expired boxes from another member's outbox, and says whether it did. Their own phone
 * may be putting a new location at this very moment, so it is read again and written only if it is
 * still what was read: what they put is never written over.
 */
export async function dropExpired(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
  now: Date,
): Promise<boolean> {
  const key = outboxKey(groupId, memberId)
  const { value, mark } = await store.read(key)
  if (value === null) return false
  const stored = outboxSchema.parse(JSON.parse(value))
  const live = withoutExpired(stored, now)
  if (Object.keys(live).length === Object.keys(stored).length) return false
  return store.setIfUnchanged(key, JSON.stringify(live), mark)
}

export async function deleteGroupData(store: RelayStore, groupId: GroupId): Promise<void> {
  await purgeMembers(store, groupId, () => false)
  await store.delete(`${GROUP_PREFIX}${groupId}`)
}
