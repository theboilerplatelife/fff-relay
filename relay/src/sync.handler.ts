import {
  LOCATION_RETENTION_HOURS,
  WAKE_SKIP_AFTER_REPORT_MS,
  syncRequestSchema,
} from '@domain/index'
import type {
  GroupId,
  InboxItem,
  MemberId,
  MessageKind,
  PushService,
  SyncResponse,
} from '@domain/index'
import { provenAmong } from './auth'
import type { Caller } from './auth'
import { fail } from './errors'
import { loadOutbox, requireGroup, saveOutbox, stateOf } from './group.repository'
import { noteGroupUsed } from './idle'
import { wakeMembers } from './push.handler'
import { withoutHeld } from './held-boxes'
import type { Outbox } from './group.repository'
import type { RelayContext } from './relay'
import { deleteTrailRecord } from './trail.repository'

const MS_PER_HOUR = 60 * 60 * 1000

/** Location boxes expire; names and places stay until replaced or dropped. */
function expiryFor(kind: MessageKind, now: Date): string | null {
  if (kind !== 'location') return null
  return new Date(now.getTime() + LOCATION_RETENTION_HOURS * MS_PER_HOUR).toISOString()
}

function withoutExpired(outbox: Outbox, now: Date): Outbox {
  const live = Object.entries(outbox).filter(
    ([, entry]) => entry.expiresAt === null || Date.parse(entry.expiresAt) > now.getTime(),
  )
  return Object.fromEntries(live)
}

/**
 * Whether the member whose outbox this is reported from their phone's background task within
 * `WAKE_SKIP_AFTER_REPORT_MS`: that phone is syncing by itself, and needs no waking. Only a
 * location put by a sync that said so counts (`reporting`): one put with the app open, or by a
 * phone the relay itself woke, shows no phone that will sync again unasked. One dated after
 * `now`, from a host whose clock went back, does not count.
 */
function reportedLately(outbox: Outbox, now: Date): boolean {
  const reported = outbox.location?.reportedAt
  return reported !== undefined && isRecent(reported, now)
}

/** Whether a report made at `reportedAt` can still keep its phone asleep. */
function isRecent(reportedAt: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(reportedAt)
  return age >= 0 && age < WAKE_SKIP_AFTER_REPORT_MS
}

/**
 * When the phone putting this location last reported from its background task, to keep with the
 * location: now, if this sync is such a report; else the time already kept, but only while it can
 * still keep the phone asleep. One that no longer can is not carried on, so the relay does not
 * hold for weeks when a phone last had background sharing on.
 */
function reportedAtFor(
  reporting: boolean,
  kept: string | undefined,
  now: Date,
): string | undefined {
  if (reporting) return now.toISOString()
  return kept !== undefined && isRecent(kept, now) ? kept : undefined
}

function boxesFor(recipientId: MemberId, senderId: MemberId, outbox: Outbox): InboxItem[] {
  return Object.entries(outbox).flatMap(([kind, entry]) => {
    const box = entry.boxes[recipientId]
    if (box === undefined) return []
    return [{ kind: kind as MessageKind, from: senderId, ...box, writtenAt: entry.writtenAt }]
  })
}

/**
 * One round trip for a member: store the boxes they publish, then return every
 * box addressed to them. The relay handles only ciphertext and recipient ids.
 */
export async function sync(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
  body: unknown,
): Promise<SyncResponse> {
  const loadedGroup = await requireGroup(context.store, groupId)
  const { record, verified } = loadedGroup
  const callerId = provenAmong(caller, verified.members)
  const memberIds = verified.members.map((m) => m.id)
  // A member connected: the group is in use today. Noted before the answer goes out, so that
  // this phone's next request, a new member list it may be, finds the record as it now is.
  await noteGroupUsed(context, groupId, loadedGroup)
  const request = syncRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Malformed sync request')
  const now = context.now()

  const loaded = await Promise.all(
    memberIds.map(async (memberId) => {
      const stored = await loadOutbox(context.store, groupId, memberId)
      const live = withoutExpired(stored, now)
      return {
        memberId,
        outbox: live,
        changed: Object.keys(live).length !== Object.keys(stored).length,
        // Their location expired with this sync: their route goes with it (below).
        locationGone: stored.location !== undefined && live.location === undefined,
      }
    }),
  )

  // Settings are kept only from those who run the group: its owner, and the admins the owner
  // named. No phone reads anyone else's, and they are the one kind of box that may be long, so
  // a member's are not stored. They are left out, not refused: a phone that was an admin until
  // a moment ago still sends its own, and has to get this answer to learn that it is none now.
  const runsGroup = callerId === record.adminId || verified.admins.includes(callerId)
  const put = request.data.put.filter((outgoing) => outgoing.kind !== 'geofences' || runsGroup)
  for (const entry of loaded) {
    if (entry.memberId !== callerId) continue
    for (const { kind, boxes } of put) {
      const allowed = boxes.filter((box) => memberIds.includes(box.to))
      const reportedAt =
        kind !== 'location'
          ? undefined
          : reportedAtFor(request.data.reporting === true, entry.outbox.location?.reportedAt, now)
      entry.outbox[kind] = {
        writtenAt: now.toISOString(),
        expiresAt: expiryFor(kind, now),
        ...(reportedAt === undefined ? {} : { reportedAt }),
        boxes: Object.fromEntries(
          allowed.map(({ to, keyId, ciphertext }) => [to, { keyId, ciphertext }]),
        ),
      }
    }
    const held = entry.outbox.location !== undefined
    entry.locationGone ||= held && request.data.drop.includes('location')
    // A paused phone drops its location at every sync: with none left, there is nothing to write.
    const dropped = request.data.drop.filter((kind) => entry.outbox[kind] !== undefined)
    for (const kind of dropped) delete entry.outbox[kind]
    entry.changed ||= request.data.put.length > 0 || dropped.length > 0
  }
  // A member's route goes with their location: when their phone removes it, as on pausing, and
  // when it expires. No route is served without a live location (`exchangeTrails`) either way.
  await Promise.all(
    loaded
      .filter((entry) => entry.locationGone)
      .map((entry) => deleteTrailRecord(context.store, groupId, entry.memberId)),
  )

  await Promise.all(
    loaded
      .filter((entry) => entry.changed)
      .map((entry) => saveOutbox(context.store, groupId, entry.memberId, entry.outbox)),
  )

  // A new location is what can move someone into or out of a place, so the members it was
  // sealed for are woken to look. Nothing else is: a phone woken this way reports no location.
  // And not those whose phones reported lately from the background: they sync about once a
  // minute as it is, and read this location in that answer.
  const location = request.data.put.find((outgoing) => outgoing.kind === 'location')
  if (location) {
    const readers = location.boxes.map((box) => box.to)
    const awake = loaded.filter((entry) => reportedLately(entry.outbox, now))
    const recipients = memberIds.filter(
      (id) =>
        id !== callerId && readers.includes(id) && !awake.some((entry) => entry.memberId === id),
    )
    // The boxes are already stored: a wake-up that cannot be sent must not fail the sync. And
    // the answer does not wait for it, or how long it took would tell the sender whether
    // anyone it wrote to has an alert on.
    const waking = wakeMembers(context, groupId, recipients).catch(() => undefined)
    if (context.defer) context.defer(waking)
    else await waking
  }

  // A relay that holds push access lists the services it sends through; one that forwards says
  // so on its own, since a build that met `forwarded` in that list would refuse the whole answer.
  const services = context.push?.services ?? []
  const direct = services.filter((service): service is PushService => service !== 'forwarded')
  return {
    have: verified.tag,
    group: request.data.have === verified.tag ? null : stateOf(record),
    // Those this phone says it still holds, just as they are kept here, are named and not sent.
    ...withoutHeld(
      loaded.flatMap((entry) => boxesFor(callerId, entry.memberId, entry.outbox)),
      request.data.held,
    ),
    ...(direct.length > 0 ? { push: direct } : {}),
    ...(services.includes('forwarded') ? { forwards: true } : {}),
    // Routes are kept apart from these boxes: `POST /v2/groups/{id}/trails`.
    trails: true,
  }
}
