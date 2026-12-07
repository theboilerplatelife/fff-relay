import { ROSTER_WITH_ADMINS } from '../constants'
import type { MemberId } from '../schemas/crypto.schema'
import type { CanSee, Charter, Roster } from '../schemas/roster.schema'
import { ownerCanSeeIn, withOwnerAsChartered } from './owner-visibility'
import { canSeeAmong } from './roster-edit'

/** The owner's list of admins as far as an edit needs it: who they are, and at which version. */
export interface HeldCharter {
  readonly version: number
  readonly admins: readonly MemberId[]
}

/**
 * The member list the owner's phone holds when it signs a list of admins: the newest it knows.
 * A list of admins says whom the owner can see as this one does, unless it is what changes.
 */
type HeldRoster = Pick<Roster, 'groupId' | 'adminId' | 'version' | 'members'>

/** The next list of admins after `charter`, signed on top of the member list `held`. */
function nextCharter(
  charter: HeldCharter | null,
  held: HeldRoster,
  admins: readonly MemberId[],
  ownerCanSee: CanSee,
  now: Date,
): Charter {
  return {
    v: ROSTER_WITH_ADMINS,
    groupId: held.groupId,
    version: (charter?.version ?? 0) + 1,
    basedOn: held.version,
    ownerId: held.adminId,
    issuedAt: now.toISOString(),
    admins: [...admins],
    ownerCanSee,
  }
}

/**
 * The owner's list of admins after naming `id`. `charter` is the list as it stands: null in a
 * group whose owner has named nobody yet. Naming someone already named changes nothing but the
 * version. `held` is the member list the owner's phone holds, which the new list of admins says
 * it was signed on top of; the member list sent with it must be a later one.
 */
export function withAdmin(
  charter: HeldCharter | null,
  held: HeldRoster,
  id: MemberId,
  now: Date,
): Charter {
  const others = (charter?.admins ?? []).filter((admin) => admin !== id)
  return nextCharter(charter, held, [...others, id], ownerCanSeeIn(held), now)
}

/**
 * The owner's list without `id`. The list stays, empty if need be, and its version rises: the
 * one that named them must never be taken again.
 */
export function withoutAdmin(
  charter: HeldCharter,
  held: HeldRoster,
  id: MemberId,
  now: Date,
): Charter {
  const admins = charter.admins.filter((admin) => admin !== id)
  return nextCharter(charter, held, admins, ownerCanSeeIn(held), now)
}

/**
 * The owner's list of admins signed again, naming the same people, on top of the member list
 * held now. It opens a new span of versions for member lists once the one before is used up,
 * which an admin can bring about by signing one at its far end.
 */
export function renewedCharter(charter: HeldCharter, held: HeldRoster, now: Date): Charter {
  return nextCharter(charter, held, charter.admins, ownerCanSeeIn(held), now)
}

/** What the owner's phone sends to change whom the owner can see, where there are admins. */
export interface OwnerVisibilityChange {
  readonly roster: Roster
  readonly charter: Charter
}

/**
 * The owner changing whom they can see, in a group with a list of admins: the member list with
 * the change, and the owner's list of admins signed again, naming the same people, to say the
 * same. The two go out together, as for a change of admins. `held` is the member list the owner's
 * phone holds, which the new list of admins is signed on top of; `roster` is that one with
 * anyone who has just joined written in, so the owner can choose to see them. A list keeps only
 * other members of `roster`, as `withVisibility` does.
 */
export function withOwnerVisibility(
  charter: HeldCharter,
  held: HeldRoster,
  roster: Roster,
  canSee: CanSee,
  now: Date,
): OwnerVisibilityChange {
  const ownerCanSee = canSeeAmong(roster, roster.adminId, canSee)
  const changed = withOwnerAsChartered(roster, ownerCanSee)
  return {
    roster: { ...changed, version: roster.version + 1, issuedAt: now.toISOString() },
    charter: nextCharter(charter, held, charter.admins, ownerCanSee, now),
  }
}

/**
 * A member list as `signerId` would sign it under the owner's list of admins: it names its signer
 * and that list's version. From the first list of admins on, the owner's own member lists take
 * this shape too.
 */
export function signedBy(
  roster: Roster,
  signerId: Roster['adminId'],
  charter: Pick<Charter, 'version'>,
): Roster {
  const { v: _was, ...fields } = roster
  return { ...fields, v: ROSTER_WITH_ADMINS, signerId, charterVersion: charter.version }
}
