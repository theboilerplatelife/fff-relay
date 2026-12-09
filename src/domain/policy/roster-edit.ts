import { INVITE_TTL_HOURS, PROTOCOL_VERSION } from '../constants'
import type { InviteId, KeyBundle, MemberId } from '../schemas/crypto.schema'
import type { Admission, CanSee, Roster, RosterInvite } from '../schemas/roster.schema'
import { resolveAdmitted } from './roster-policy'

function isLive(invite: RosterInvite, now: Date): boolean {
  return Date.parse(invite.expiresAt) > now.getTime()
}

function nextVersion(roster: Roster, now: Date): Pick<Roster, 'version' | 'issuedAt'> {
  return { version: roster.version + 1, issuedAt: now.toISOString() }
}

/** The device that creates a group: its member id, and the keys that id stands for. */
export interface Founder {
  readonly id: MemberId
  readonly keys: KeyBundle
}

/** The first roster of a new group: the owner alone, able to see everyone who joins. */
export function initialRoster(groupId: Roster['groupId'], owner: Founder, now: Date): Roster {
  return {
    v: PROTOCOL_VERSION,
    groupId,
    version: 1,
    adminId: owner.id,
    issuedAt: now.toISOString(),
    members: [{ id: owner.id, keys: owner.keys, canSee: 'everyone' }],
    invites: [],
  }
}

/** Adds an open invite and drops any that have expired. */
export function withInvite(roster: Roster, invite: RosterInvite, now: Date): Roster {
  return {
    ...roster,
    ...nextVersion(roster, now),
    invites: [...roster.invites.filter((i) => isLive(i, now)), invite],
  }
}

/**
 * Cancels an open invite: the roster without it, and without any that have expired, so nobody
 * can join with its link. Returns null when it is not open: not in the roster, or expired. The
 * caller passes a roster whose admissions are folded in (`withAdmissionsFolded`), so an invite
 * someone has joined with is no longer in it either.
 */
export function withoutInvite(roster: Roster, inviteId: InviteId, now: Date): Roster | null {
  if (!roster.invites.some((i) => i.id === inviteId && isLive(i, now))) return null
  return {
    ...roster,
    ...nextVersion(roster, now),
    invites: roster.invites.filter((i) => i.id !== inviteId && isLive(i, now)),
  }
}

const MS_PER_HOUR = 60 * 60 * 1000

/** An invite still open, as the owner and admins are shown it. */
export interface OpenInvite extends RosterInvite {
  /**
   * When it was made. The roster keeps only when an invite expires, and every invite lasts
   * `INVITE_TTL_HOURS` from when it was made, so this is that much before.
   */
  readonly madeAt: string
}

/**
 * The invites still open, newest first: those that have not expired and that nobody has joined
 * with, by the admissions a phone takes (`resolveAdmitted`), whether or not the roster has been
 * written since. Callers pass only admissions that hold, as for `resolveAdmitted`.
 */
export function openInvites(
  roster: Roster,
  admissions: readonly Admission[],
  now: Date,
): readonly OpenInvite[] {
  const taken = new Set(resolveAdmitted(roster, admissions).map((a) => a.inviteId))
  return roster.invites
    .filter((invite) => isLive(invite, now) && !taken.has(invite.id))
    .map((invite) => ({
      ...invite,
      madeAt: new Date(Date.parse(invite.expiresAt) - INVITE_TTL_HOURS * MS_PER_HOUR).toISOString(),
    }))
    .reverse()
}

/**
 * Writes admitted members into the roster proper and retires their invites,
 * along with any expired ones. Returns null when there is nothing to change.
 */
export function withAdmissionsFolded(
  roster: Roster,
  admissions: readonly Admission[],
  now: Date,
): Roster | null {
  const admitted = resolveAdmitted(roster, admissions)
  const consumed = new Set(admitted.map((a) => a.inviteId))
  const invites = roster.invites.filter((i) => !consumed.has(i.id) && isLive(i, now))
  if (admitted.length === 0 && invites.length === roster.invites.length) return null
  return {
    ...roster,
    ...nextVersion(roster, now),
    members: [...roster.members, ...admitted.map((a) => a.member)],
    invites,
  }
}

function withoutId(canSee: CanSee, memberId: MemberId): CanSee {
  return canSee === 'everyone' ? canSee : canSee.filter((id) => id !== memberId)
}

/**
 * Removes a member, and removes them from everyone else's visibility list.
 * Returns null if they are not in the roster or are its admin.
 */
export function withoutMember(roster: Roster, memberId: MemberId, now: Date): Roster | null {
  if (memberId === roster.adminId || !roster.members.some((m) => m.id === memberId)) return null
  return {
    ...roster,
    ...nextVersion(roster, now),
    members: roster.members
      .filter((m) => m.id !== memberId)
      .map((m) => ({ ...m, canSee: withoutId(m.canSee, memberId) })),
  }
}

/** Whose location a member may be set to see: a list keeps only other current members. */
export function canSeeAmong(roster: Roster, memberId: MemberId, canSee: CanSee): CanSee {
  if (canSee === 'everyone') return canSee
  const known = new Set(roster.members.map((m) => m.id))
  return canSee.filter((id) => id !== memberId && known.has(id))
}

/**
 * Sets whose location a member may see. A list is limited to current members
 * other than themselves. Returns null if the member is not in the roster.
 */
export function withVisibility(
  roster: Roster,
  memberId: MemberId,
  canSee: CanSee,
  now: Date,
): Roster | null {
  if (!roster.members.some((m) => m.id === memberId)) return null
  const allowed = canSeeAmong(roster, memberId, canSee)
  return {
    ...roster,
    ...nextVersion(roster, now),
    members: roster.members.map((m) => (m.id === memberId ? { ...m, canSee: allowed } : m)),
  }
}
