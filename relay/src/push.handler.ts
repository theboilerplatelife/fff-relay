import { WAKE_MIN_INTERVAL_MS, pushRequestSchema } from '@domain/index'
import type { GroupId, MemberId } from '@domain/index'
import { provenAmong } from './auth'
import type { Caller } from './auth'
import { fail } from './errors'
import { requireGroup } from './group.repository'
import {
  deletePushRecord,
  listPushMembers,
  loadPushRecord,
  savePushRecord,
} from './push.repository'
import type { PushRecord } from './push.repository'
import type { PushSender } from './push/sender'
import type { RelayContext } from './relay'

/**
 * Sets or clears where the relay may wake the calling member's phone. A phone sends its
 * token only while its owner has an alert on, and clears it when the last one is off.
 */
export async function setPushToken(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
  body: unknown,
): Promise<{ ok: true }> {
  const { verified } = await requireGroup(context.store, groupId)
  const callerId = provenAmong(caller, verified.members)
  const request = pushRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Expected a push token or null')
  const { token } = request.data
  if (token === null) {
    await deletePushRecord(context.store, groupId, callerId)
    return { ok: true }
  }
  if (!context.push?.services.includes(token.service)) {
    return fail(400, 'bad_request', 'This relay cannot wake phones through that service')
  }
  const known = await loadPushRecord(context.store, groupId, callerId)
  await savePushRecord(context.store, groupId, callerId, {
    token,
    wokenAt: known?.wokenAt ?? null,
  })
  return { ok: true }
}

/** Two stored tokens are the same phone at the same push service. */
const sameToken = (a: PushRecord, b: PushRecord) =>
  JSON.stringify(a.token) === JSON.stringify(b.token)

/**
 * Wakes one member if they asked to be and were not woken in the last `WAKE_MIN_INTERVAL_MS`.
 * The interval is claimed before the push is sent, so reports that arrive while it is on its way
 * do not wake them again.
 * The record is read again before anything is written after the send: if in the meantime the
 * token was cleared, replaced, or purged with the member or the group, it is left alone.
 */
async function wakeMember(
  context: RelayContext,
  sender: PushSender,
  groupId: GroupId,
  memberId: MemberId,
): Promise<void> {
  const record = await loadPushRecord(context.store, groupId, memberId)
  if (record === null) return
  const now = context.now()
  const since = record.wokenAt === null ? Infinity : now.getTime() - Date.parse(record.wokenAt)
  if (since < WAKE_MIN_INTERVAL_MS) return
  await savePushRecord(context.store, groupId, memberId, {
    ...record,
    wokenAt: now.toISOString(),
  })

  const outcome = await sender.wake(record.token)
  if (outcome === 'sent') return
  const current = await loadPushRecord(context.store, groupId, memberId)
  if (current === null || !sameToken(current, record)) return
  if (outcome === 'gone') await deletePushRecord(context.store, groupId, memberId)
  // Not sent: give the interval back, so the next report tries again.
  else
    await savePushRecord(context.store, groupId, memberId, { ...current, wokenAt: record.wokenAt })
}

/**
 * Wakes each of `recipients` who asked to be woken, at most once every
 * `WAKE_MIN_INTERVAL_MS`. A token the push service says is gone is forgotten.
 */
export async function wakeMembers(
  context: RelayContext,
  groupId: GroupId,
  recipients: readonly MemberId[],
): Promise<void> {
  const sender = context.push
  if (!sender || recipients.length === 0) return
  const registered = new Set(await listPushMembers(context.store, groupId))
  await Promise.all(
    recipients
      .filter((memberId) => registered.has(memberId))
      .map((memberId) => wakeMember(context, sender, groupId, memberId)),
  )
}
