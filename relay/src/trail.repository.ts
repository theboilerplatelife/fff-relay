import { z } from 'zod'
import { ciphertextSchema, keyIdSchema, memberIdSchema, timestampSchema } from '@domain/index'
import type { GroupId, MemberId } from '@domain/index'
import type { RelayStore } from './store'

const TRAIL_PREFIX = 'trail/'

/**
 * One member's route of the last day, sealed separately for each member who may see their
 * location, each with the pair key it names, and when it stops being served.
 */
const trailRecordSchema = z.object({
  writtenAt: timestampSchema,
  expiresAt: timestampSchema,
  boxes: z.record(memberIdSchema, z.object({ keyId: keyIdSchema, ciphertext: ciphertextSchema })),
})
export type TrailRecord = z.infer<typeof trailRecordSchema>

const keyOf = (groupId: GroupId, memberId: MemberId) => `${TRAIL_PREFIX}${groupId}/${memberId}`

export async function loadTrailRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
): Promise<TrailRecord | null> {
  const raw = await store.get(keyOf(groupId, memberId))
  if (raw === null) return null
  try {
    const parsed = trailRecordSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function saveTrailRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
  record: TrailRecord,
): Promise<void> {
  await store.set(keyOf(groupId, memberId), JSON.stringify(record))
}

export async function deleteTrailRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
): Promise<void> {
  await store.delete(keyOf(groupId, memberId))
}

/** Deletes the route of everyone in the group for whom `keep` is false. */
export async function purgeTrailRecords(
  store: RelayStore,
  groupId: GroupId,
  keep: (memberId: string) => boolean,
): Promise<void> {
  const prefix = `${TRAIL_PREFIX}${groupId}/`
  const keys = await store.list(prefix)
  await Promise.all(
    keys.filter((key) => !keep(key.slice(prefix.length))).map((key) => store.delete(key)),
  )
}
