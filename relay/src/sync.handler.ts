import { LOCATION_RETENTION_HOURS, syncRequestSchema } from '@domain/index'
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
import type { Outbox } from './group.repository'
import type { RelayContext } from './relay'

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
      entry.outbox[kind] = {
        writtenAt: now.toISOString(),
        expiresAt: expiryFor(kind, now),
        boxes: Object.fromEntries(
          allowed.map(({ to, keyId, ciphertext }) => [to, { keyId, ciphertext }]),
        ),
      }
    }
    for (const kind of request.data.drop) delete entry.outbox[kind]
    entry.changed ||= request.data.put.length > 0 || request.data.drop.length > 0
  }

  await Promise.all(
    loaded
      .filter((entry) => entry.changed)
      .map((entry) => saveOutbox(context.store, groupId, entry.memberId, entry.outbox)),
  )

  // A new location is what can move someone into or out of a place, so the members it was
  // sealed for are woken to look. Nothing else is: a phone woken this way reports no location.
  const location = request.data.put.find((outgoing) => outgoing.kind === 'location')
  if (location) {
    const readers = location.boxes.map((box) => box.to)
    const recipients = memberIds.filter((id) => id !== callerId && readers.includes(id))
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
    inbox: loaded.flatMap((entry) => boxesFor(callerId, entry.memberId, entry.outbox)),
    ...(direct.length > 0 ? { push: direct } : {}),
    ...(services.includes('forwarded') ? { forwards: true } : {}),
  }
}
