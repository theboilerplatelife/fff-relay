import { z } from 'zod'
import { ciphertextSchema, keyIdSchema, memberIdSchema, timestampSchema } from '@domain/index'
import type { GroupId, MemberId } from '@domain/index'
import type { RelayStore } from './store'

const PHOTO_PREFIX = 'photo/'

/** One member's photo, sealed separately for each of the others, each with the pair key it names. */
const photoRecordSchema = z.object({
  writtenAt: timestampSchema,
  boxes: z.record(memberIdSchema, z.object({ keyId: keyIdSchema, ciphertext: ciphertextSchema })),
})
export type PhotoRecord = z.infer<typeof photoRecordSchema>

const keyOf = (groupId: GroupId, memberId: MemberId) => `${PHOTO_PREFIX}${groupId}/${memberId}`

export async function loadPhotoRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
): Promise<PhotoRecord | null> {
  const raw = await store.get(keyOf(groupId, memberId))
  if (raw === null) return null
  try {
    const parsed = photoRecordSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function savePhotoRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
  record: PhotoRecord,
): Promise<void> {
  await store.set(keyOf(groupId, memberId), JSON.stringify(record))
}

export async function deletePhotoRecord(
  store: RelayStore,
  groupId: GroupId,
  memberId: MemberId,
): Promise<void> {
  await store.delete(keyOf(groupId, memberId))
}

/** Deletes the photo of everyone in the group for whom `keep` is false. */
export async function purgePhotoRecords(
  store: RelayStore,
  groupId: GroupId,
  keep: (memberId: string) => boolean,
): Promise<void> {
  const prefix = `${PHOTO_PREFIX}${groupId}/`
  const keys = await store.list(prefix)
  await Promise.all(
    keys.filter((key) => !keep(key.slice(prefix.length))).map((key) => store.delete(key)),
  )
}
