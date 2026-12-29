import {
  MAX_CLOCK_SKEW_MS,
  MAX_GROUP_MEMBERS,
  joinRequestSchema,
  openAdmission,
  stateTag,
} from '@domain/index'
import type { Admission, GroupId, GroupStateResponse, HybridSigned, MemberId } from '@domain/index'
import { protocolVerifier } from '@infrastructure/crypto/verify'
import { provenBy } from './auth'
import type { Caller } from './auth'
import { fail } from './errors'
import { requireGroup, saveGroup, stateOf } from './group.repository'
import type { GroupRecord, LoadedGroup } from './group.repository'
import type { RelayContext } from './relay'

/** An admission that holds (`openAdmission`): signed with its invite's keys, for keys its own. */
function readAdmission(signed: HybridSigned): Admission {
  return (
    openAdmission(signed, protocolVerifier) ??
    fail(400, 'invite_invalid', 'Admission is malformed or its signature does not verify')
  )
}

/** How many times a join is checked again against a group that changed while it was stored. */
const JOIN_ATTEMPTS = 3

/**
 * Admits the caller to `group`, as it was read, with their admission, or answers with the group as it is if they are in it
 * already. Null when the group changed between reading it and storing the admission: nothing
 * was stored, and the join must be checked again against the group as it is now.
 */
async function tryJoin(
  context: RelayContext,
  callerId: MemberId,
  groupId: GroupId,
  { record, verified, mark }: LoadedGroup,
  signed: HybridSigned,
  admission: Admission,
): Promise<GroupStateResponse | null> {
  const unchanged = { have: verified.tag, group: stateOf(record) }
  if (verified.members.some((m) => m.id === callerId)) return unchanged

  const invite = verified.roster.invites.find((i) => i.id === admission.inviteId)
  if (!invite) return fail(403, 'invite_invalid', 'This invite is not valid')
  const now = context.now().getTime()
  const admittedAt = Date.parse(admission.admittedAt)
  const expiresAt = Date.parse(invite.expiresAt)
  if (now > expiresAt || admittedAt > expiresAt) {
    return fail(403, 'invite_expired', 'This invite has expired')
  }
  if (Math.abs(now - admittedAt) > MAX_CLOCK_SKEW_MS) {
    return fail(400, 'bad_request', 'Device clock is too far from the relay clock')
  }
  if (verified.admissions.some((a) => a.inviteId === invite.id)) {
    return fail(409, 'invite_used', 'This invite has already been used')
  }
  if (verified.members.length >= MAX_GROUP_MEMBERS) {
    return fail(403, 'group_full', 'This group is full')
  }
  const next: GroupRecord = { ...record, admissions: [...record.admissions, signed] }
  if (!(await saveGroup(context.store, groupId, next, mark))) return null
  const tag = stateTag(verified.roster.version, next.admissions.length, verified.charterVersion)
  return { have: tag, group: stateOf(next) }
}

export async function joinGroup(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
  body: unknown,
): Promise<GroupStateResponse> {
  let group = await requireGroup(context.store, groupId)
  const request = joinRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Expected a signed admission')
  const admission = readAdmission(request.data.admission)
  if (admission.groupId !== groupId || admission.memberId !== caller.id) {
    return fail(403, 'forbidden', 'Admission was issued for a different device or group')
  }
  // The request is signed with the keys the admission lets in, which its member id stands for.
  const callerId = provenBy(caller, admission.keys)
  // An admission is stored into the record it was checked against, or not at all: stored over a
  // member list or a list of admins that arrived meanwhile, it would put the older ones back.
  // Only the first attempt goes by the group as read above: one that found it changed reads it
  // again.
  for (let attempt = 0; attempt < JOIN_ATTEMPTS; attempt++) {
    if (attempt > 0) group = await requireGroup(context.store, groupId)
    const signed = request.data.admission
    const joined = await tryJoin(context, callerId, groupId, group, signed, admission)
    if (joined) return joined
  }
  return fail(409, 'conflict', 'The group is changing. Try again in a moment.')
}
