import { MAX_GROUP_MEMBERS } from '../constants'
import type { InviteId, MemberId } from '../schemas/crypto.schema'
import type { Admission, Roster, RosterMember } from '../schemas/roster.schema'

export interface AdmittedMember {
  /** The member, with the keys their admission carries. */
  readonly member: RosterMember
  readonly inviteId: InviteId
}

function compareAdmissions(a: Admission, b: Admission): number {
  const byTime = Date.parse(a.admittedAt) - Date.parse(b.admittedAt)
  if (byTime !== 0) return byTime
  return a.memberId < b.memberId ? -1 : 1
}

/**
 * Members let in by an invite but not yet written into the roster by the admin.
 * Each invite admits at most one device. The choice is deterministic, so every
 * device reaches the same answer even if the relay reorders or adds admissions.
 * Callers must pass only admissions that hold (`openAdmission`): signed with the invite's keys,
 * which fingerprint to its id, for keys that fingerprint to the member's.
 */
export function resolveAdmitted(
  roster: Roster,
  admissions: readonly Admission[],
): readonly AdmittedMember[] {
  const taken = new Set<MemberId>(roster.members.map((m) => m.id))
  const admitted: AdmittedMember[] = []
  for (const invite of roster.invites) {
    if (taken.size >= MAX_GROUP_MEMBERS) break
    const winner = admissions
      .filter(
        (a) =>
          a.inviteId === invite.id &&
          a.groupId === roster.groupId &&
          Date.parse(a.admittedAt) <= Date.parse(invite.expiresAt) &&
          !taken.has(a.memberId),
      )
      .sort(compareAdmissions)[0]
    if (winner) {
      taken.add(winner.memberId)
      admitted.push({
        member: { id: winner.memberId, keys: winner.keys, canSee: invite.canSee },
        inviteId: invite.id,
      })
    }
  }
  return admitted
}

/** Everyone currently in the group: the signed roster plus valid admissions. */
export function resolveMembers(
  roster: Roster,
  admissions: readonly Admission[],
): readonly RosterMember[] {
  return [...roster.members, ...resolveAdmitted(roster, admissions).map((a) => a.member)]
}

/** Deny by default: a viewer sees a member only when the roster grants it. */
export function canView(
  members: readonly Pick<RosterMember, 'id' | 'canSee'>[],
  viewerId: MemberId,
  subjectId: MemberId,
): boolean {
  const viewer = members.find((m) => m.id === viewerId)
  if (!viewer || !members.some((m) => m.id === subjectId)) return false
  if (viewerId === subjectId) return true
  return viewer.canSee === 'everyone' || viewer.canSee.includes(subjectId)
}

/** The other members allowed to see `subjectId` — the recipients of their location. */
export function viewersOf(
  members: readonly Pick<RosterMember, 'id' | 'canSee'>[],
  subjectId: MemberId,
): readonly MemberId[] {
  return members
    .filter((m) => m.id !== subjectId && canView(members, m.id, subjectId))
    .map((m) => m.id)
}

/**
 * A short tag naming one version of a group's membership: a phone says which it has, and the
 * relay sends the state only when its own differs. It names the owner's list of admins too, where
 * there is one, since a newer one makes a newer state whatever the member list's version: a tag
 * without it could match across the two, and the newer state would never be sent. A group with
 * no list of admins keeps the tag it always had.
 */
export function stateTag(
  rosterVersion: number,
  admissionCount: number,
  charterVersion: number,
): string {
  const tag = `${rosterVersion}.${admissionCount}`
  return charterVersion > 0 ? `${charterVersion}.${tag}` : tag
}
