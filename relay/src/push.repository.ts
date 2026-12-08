import { z } from 'zod'
import { pushTokenSchema, timestampSchema } from '@domain/index'
import type { GroupId, MemberId } from '@domain/index'
import type { RelayStore } from './store'

const PUSH_PREFIX = 'push/'

/**
 * Where a member asked to be woken, and when they last were: their Expo push token, or that token
 * sealed for FFF's forwarder, which this relay cannot read. Records kept before forwarding hold
 * the first, and read as they did.
 */
const pushRecordSchema = z.object({
  token: pushTokenSchema,
  wokenAt: timestampSchema.nullable(),
})
export type PushRecord = z.infer<typeof pushRecordSchema>

const keyOf = (groupId: GroupId, memberId: MemberId) => `${PUSH_PREFIX}${groupId}/${memberId}`

export async function loadPushRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
): Promise<PushRecord | null> {
  const raw = await store.get(keyOf(groupId, memberId))
  if (raw === null) return null
  try {
    const parsed = pushRecordSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function savePushRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
  record: PushRecord,
): Promise<void> {
  await store.set(keyOf(groupId, memberId), JSON.stringify(record))
}

export async function deletePushRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
): Promise<void> {
  await store.delete(keyOf(groupId, memberId))
}

/** The members of a group who asked to be woken. */
export async function listPushMembers(store: RelayStore, groupId: GroupId): Promise<string[]> {
  const prefix = `${PUSH_PREFIX}${groupId}/`
  return (await store.list(prefix)).map((key) => key.slice(prefix.length))
}

/** Forgets where to wake everyone in the group for whom `keep` is false. */
export async function purgePushRecords(
  store: RelayStore,
  groupId: GroupId,
  keep: (memberId: string) => boolean,
): Promise<void> {
  const prefix = `${PUSH_PREFIX}${groupId}/`
  const keys = await store.list(prefix)
  await Promise.all(
    keys.filter((key) => !keep(key.slice(prefix.length))).map((key) => store.delete(key)),
  )
}
