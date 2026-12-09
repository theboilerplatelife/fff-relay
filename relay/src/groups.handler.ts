import {
  admissionSchema,
  isSameStateVersion,
  mayReplaceState,
  openSigned,
  rosterRequestSchema,
  rosterSchema,
  signerOf,
  stateTag,
  verifyGroupState,
} from '@domain/index'
import type { GroupId, GroupStateResponse, HybridSigned, VerifiedGroup } from '@domain/index'
import { protocolVerifier } from '@infrastructure/crypto/verify'
import { provenAmong, provenBy } from './auth'
import type { Caller } from './auth'
import { fail } from './errors'
import {
  countGroups,
  deleteGroupData,
  findGroup,
  purgeOutboxes,
  requireGroup,
  saveGroup,
  stateOf,
} from './group.repository'
import type { GroupRecord } from './group.repository'
import { purgePairKeys } from './pair-key.repository'
import { purgePhotoRecords } from './photo.repository'
import { purgePushRecords } from './push.repository'
import { purgeTrailRecords } from './trail.repository'
import { dayOf, removeIdleGroups } from './idle'
import type { RelayContext } from './relay'

/**
 * The first member list of a new group, checked as every phone checks one (`verifyGroupState`):
 * a plain one its owner signed, with both signatures, with every member's keys their own. A group
 * starts with no list of admins, and a member list of the second kind is good only beside one.
 */
function readFirstRoster(signed: HybridSigned): VerifiedGroup {
  const ownerId = openSigned(signed, rosterSchema, () => true)?.adminId
  const verified =
    ownerId === undefined
      ? null
      : verifyGroupState({ roster: signed, admissions: [] }, ownerId, protocolVerifier, 0)
  return (
    verified ?? fail(400, 'bad_request', 'Roster is malformed or its signature does not verify')
  )
}

export async function createGroup(
  context: RelayContext,
  caller: Caller,
  body: unknown,
): Promise<GroupStateResponse> {
  const request = rosterRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Expected a signed roster')
  const { roster, members } = readFirstRoster(request.data.roster)
  if (roster.adminId !== caller.id) return fail(403, 'forbidden', 'A group is created by its admin')
  // The request is signed with the keys the owner's id stands for, as its member list holds them.
  const owner = members.find((m) => m.id === caller.id)
  provenBy(caller, owner?.keys ?? fail(400, 'bad_request', 'A member list must hold its owner'))
  if (roster.version !== 1) return fail(400, 'bad_request', 'A new group starts at version 1')
  if (await findGroup(context.store, roster.groupId)) {
    return fail(409, 'conflict', 'That group already exists')
  }
  // Groups nobody has used for the whole period make room first, if the relay has not looked
  // today: a relay full of abandoned groups would otherwise stay full, with nobody left to
  // connect and set it looking. A look that fails must not fail the new group.
  await removeIdleGroups(context).catch(() => undefined)
  if ((await countGroups(context.store)) >= context.maxGroups) {
    return fail(403, 'relay_full', 'This relay is not accepting new groups')
  }
  const record: GroupRecord = {
    adminId: roster.adminId,
    createdAt: context.now().toISOString(),
    lastUsedOn: dayOf(context.now()),
    roster: request.data.roster,
    admissions: [],
  }
  if (!(await saveGroup(context.store, roster.groupId, record, null))) {
    return fail(409, 'conflict', 'That group already exists')
  }
  return { have: stateTag(roster.version, 0, 0), group: stateOf(record) }
}

/**
 * Keeps only admissions that still refer to an open invite and an unlisted member. Each was
 * checked when it was stored.
 */
function pruneAdmissions(
  admissions: readonly HybridSigned[],
  roster: VerifiedGroup['roster'],
): HybridSigned[] {
  const inviteIds = new Set(roster.invites.map((i) => i.id))
  const memberIds = new Set(roster.members.map((m) => m.id))
  return admissions.filter((signed) => {
    const admission = openSigned(signed, admissionSchema, () => true)
    return (
      admission !== null && inviteIds.has(admission.inviteId) && !memberIds.has(admission.memberId)
    )
  })
}

/**
 * Stores a new member list, and with it a new list of admins where the owner sends one.
 *
 * What is stored must verify as every phone will verify it (`verifyGroupState`): signed by the
 * group's owner, or by an admin named in the owner's list of admins and under that very list,
 * which is never older than the one stored, with both signatures and with every member's keys
 * their own. The caller is the device that signed the member list, a member of the group as it
 * is stored. That includes its version being one the list of admins allows (`isUnderCharter`),
 * so no admin can put the version out of the owner's reach. And it must be newer than what is
 * stored (`mayReplaceState`): a higher version, so that of two admins who sign at once only the
 * first is kept; and a new list of admins must have been signed on top of the member list stored,
 * so that one the owner signed without having read the newest is turned away, not taken for it.
 */
export async function replaceRoster(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
  body: unknown,
): Promise<GroupStateResponse> {
  const { record, verified, mark } = await requireGroup(context.store, groupId)
  const callerId = provenAmong(caller, verified.members)
  const request = rosterRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Expected a signed roster')
  // Who is asking is settled before any signature is checked: a member list is sent by the
  // device it names as its signer, and a member who is not one learns nothing more than that.
  const claimed = openSigned(request.data.roster, rosterSchema, () => true)
  if (!claimed) return fail(400, 'bad_request', 'Roster is malformed')
  if (callerId !== signerOf(claimed)) {
    return fail(403, 'forbidden', 'A member list is sent by the device that signed it')
  }
  const admissions = record.admissions
  const charter = request.data.charter ?? record.charter
  const proposed = { roster: request.data.roster, admissions, ...(charter ? { charter } : {}) }
  const next = verifyGroupState(proposed, record.adminId, protocolVerifier, verified.charterVersion)
  if (!next) {
    return fail(400, 'bad_request', 'Roster is malformed or its signature does not verify')
  }
  const roster = next.roster
  if (roster.groupId !== groupId) {
    return fail(400, 'bad_request', 'Roster does not belong to this group')
  }
  if (!mayReplaceState(next, verified) || isSameStateVersion(next, verified)) {
    return fail(409, 'stale_roster', 'A newer roster is already stored')
  }

  const kept: GroupRecord = {
    ...record,
    ...proposed,
    admissions: pruneAdmissions(admissions, roster),
  }
  // Stored only in place of the record this was checked against. If another request changed the
  // group meanwhile, this one is answered as stale: its sender reads the group again and signs
  // against what is there now.
  if (!(await saveGroup(context.store, groupId, kept, mark))) {
    return fail(409, 'stale_roster', 'The group changed while this was being stored')
  }

  const current = new Set<string>(roster.members.map((m) => m.id))
  for (const signed of kept.admissions) {
    const admission = openSigned(signed, admissionSchema, () => true)
    if (admission) current.add(admission.memberId)
  }
  await purgeOutboxes(context.store, groupId, (memberId) => current.has(memberId))
  await purgePushRecords(context.store, groupId, (memberId) => current.has(memberId))
  await purgePhotoRecords(context.store, groupId, (memberId) => current.has(memberId))
  await purgePairKeys(context.store, groupId, (memberId) => current.has(memberId))
  await purgeTrailRecords(context.store, groupId, (memberId) => current.has(memberId))
  const tag = stateTag(roster.version, kept.admissions.length, next.charterVersion)
  return { have: tag, group: stateOf(kept) }
}

export async function deleteGroup(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
): Promise<{ ok: true }> {
  const { record, verified } = await requireGroup(context.store, groupId)
  const callerId = provenAmong(caller, verified.members)
  // Only the device that created the group deletes it: an admin the owner named cannot.
  if (callerId !== record.adminId) return fail(403, 'forbidden', 'Only the owner can do that')
  await deleteGroupData(context.store, groupId)
  return { ok: true }
}
