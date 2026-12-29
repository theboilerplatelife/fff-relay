import { LOCATION_RETENTION_HOURS, trailRequestSchema } from '@domain/index'
import type { GroupId, MemberId, TrailItem, TrailResponse } from '@domain/index'
import { provenAmong } from './auth'
import type { Caller } from './auth'
import { fail } from './errors'
import { loadOutbox, requireGroup } from './group.repository'
import type { RelayContext } from './relay'
import { deleteTrailRecord, loadTrailRecord, saveTrailRecord } from './trail.repository'

const MS_PER_HOUR = 60 * 60 * 1000

const isLive = (expiresAt: string | null, now: Date) =>
  expiresAt === null || Date.parse(expiresAt) > now.getTime()

/**
 * Whether `from`'s latest location, still live, holds a box sealed for `to`: the one test of
 * whether `to` may still have `from`'s route. Someone `from` no longer shares a location with,
 * or a sender who paused, gets none, whatever route boxes are still stored.
 */
async function sharesLocationWith(
  context: RelayContext,
  groupId: GroupId,
  from: MemberId,
  to: MemberId,
): Promise<boolean> {
  const location = (await loadOutbox(context.store, groupId, from)).location
  return (
    location !== undefined &&
    isLive(location.expiresAt, context.now()) &&
    location.boxes[to] !== undefined
  )
}

/**
 * `from`'s route box for the caller, if it is still served, or none. Whether it may be is read at
 * the same time as the route, not after it: someone is waiting for it, with a History open.
 */
async function routeFor(
  context: RelayContext,
  groupId: GroupId,
  from: MemberId,
  callerId: MemberId,
): Promise<TrailItem[]> {
  const [record, shares] = await Promise.all([
    loadTrailRecord(context.store, groupId, from),
    sharesLocationWith(context, groupId, from, callerId),
  ])
  if (record === null) return []
  if (!isLive(record.expiresAt, context.now())) {
    await deleteTrailRecord(context.store, groupId, from)
    return []
  }
  const box = record.boxes[callerId]
  if (box === undefined || !shares) return []
  return [{ from, ...box, writtenAt: record.writtenAt }]
}

/**
 * Stores or removes the caller's route, and hands over the routes it asks for. A route is
 * ciphertext sealed for each member who may see its sender's location, like a location box, but
 * kept apart from the boxes every sync returns: a phone asks for routes only while one is on its
 * screen. It is served for `LOCATION_RETENTION_HOURS` after it was written, and only to a member
 * its sender's latest location, still live, is sealed for. Storing one is not reporting a
 * location: it wakes nobody, and leaves the sender's phone as asleep or awake as it was.
 */
export async function exchangeTrails(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
  body: unknown,
): Promise<TrailResponse> {
  const { verified } = await requireGroup(context.store, groupId)
  const callerId = provenAmong(caller, verified.members)
  const memberIds = verified.members.map((m) => m.id)
  const request = trailRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Malformed route request')
  const { put, want } = request.data

  if (put === null) await deleteTrailRecord(context.store, groupId, callerId)
  else if (put !== undefined) {
    const now = context.now()
    const allowed = put.filter((box) => box.to !== callerId && memberIds.includes(box.to))
    await saveTrailRecord(context.store, groupId, callerId, {
      writtenAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + LOCATION_RETENTION_HOURS * MS_PER_HOUR).toISOString(),
      boxes: Object.fromEntries(
        allowed.map(({ to, keyId, ciphertext }) => [to, { keyId, ciphertext }]),
      ),
    })
  }

  const senders = [...new Set(want)].filter((id) => id !== callerId && memberIds.includes(id))
  const found = await Promise.all(senders.map((from) => routeFor(context, groupId, from, callerId)))
  return { trails: found.flat() }
}
