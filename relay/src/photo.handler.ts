import { photoRequestSchema } from '@domain/index'
import type { GroupId, PhotoResponse } from '@domain/index'
import { provenAmong } from './auth'
import type { Caller } from './auth'
import { fail } from './errors'
import { requireGroup } from './group.repository'
import { deletePhotoRecord, loadPhotoRecord, savePhotoRecord } from './photo.repository'
import type { RelayContext } from './relay'

/**
 * Stores or removes the caller's photo, and hands over the photos it asks for. A photo is
 * ciphertext sealed for each member, like any other box, but it is kept apart from the boxes
 * every sync returns: a phone asks for a member's photo only when it changes.
 */
export async function exchangePhotos(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
  body: unknown,
): Promise<PhotoResponse> {
  const { verified } = await requireGroup(context.store, groupId)
  const callerId = provenAmong(caller, verified.members)
  const memberIds = verified.members.map((m) => m.id)
  const request = photoRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Malformed photo request')
  const { put, want } = request.data

  if (put === null) await deletePhotoRecord(context.store, groupId, callerId)
  else if (put !== undefined) {
    const allowed = put.filter((box) => box.to !== callerId && memberIds.includes(box.to))
    await savePhotoRecord(context.store, groupId, callerId, {
      writtenAt: context.now().toISOString(),
      boxes: Object.fromEntries(
        allowed.map(({ to, keyId, ciphertext }) => [to, { keyId, ciphertext }]),
      ),
    })
  }

  const senders = [...new Set(want)].filter((id) => id !== callerId && memberIds.includes(id))
  const records = await Promise.all(
    senders.map(async (from) => ({
      from,
      record: await loadPhotoRecord(context.store, groupId, from),
    })),
  )
  return {
    photos: records.flatMap(({ from, record }) => {
      const box = record?.boxes[callerId]
      return record && box !== undefined ? [{ from, ...box, writtenAt: record.writtenAt }] : []
    }),
  }
}
