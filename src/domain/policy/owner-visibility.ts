import type { CanSee, Roster, RosterMember } from '../schemas/roster.schema'
import type { MemberId } from '../schemas/crypto.schema'

/** As much of a member list as this needs: its owner and its members. */
type Members = Pick<Roster, 'adminId' | 'members'>

/** Whom the owner can see in a member list: nobody, in one that leaves them out. */
export function ownerCanSeeIn(roster: Members): CanSee {
  return roster.members.find((m) => m.id === roster.adminId)?.canSee ?? []
}

/**
 * Whom the owner can see among `members`, where the owner's list of admins says `chartered`:
 * everyone, or those it names who are still members. Removing someone takes them off every list
 * (`withoutMember`), the owner's too, and an admin may remove people, so a member list that has
 * lost someone the owner's list named still says the same of the owner.
 */
export function ownerCanSeeAmong(chartered: CanSee, members: readonly RosterMember[]): CanSee {
  if (chartered === 'everyone') return chartered
  return chartered.filter((id) => members.some((m) => m.id === id))
}

/** Whether two say the same of whom someone can see: everyone, or the same people. */
export function isSameCanSee(a: CanSee, b: CanSee): boolean {
  if (a === 'everyone' || b === 'everyone') return a === b
  return a.every((id) => b.includes(id)) && b.every((id) => a.includes(id))
}

/**
 * Whether a member list says of the owner what the owner's list of admins says (`chartered`),
 * of those in it. Nothing outside the list of admins counts: an admin can neither add someone
 * for the owner to see nor take someone away, and a list naming someone not yet in the group
 * would let the owner see them once they joined.
 */
export function saysOwnerAsChartered(roster: Members, chartered: CanSee): boolean {
  return isSameCanSee(ownerCanSeeIn(roster), ownerCanSeeAmong(chartered, roster.members))
}

/**
 * A member list made to say of the owner what the owner's list of admins says. Every member list
 * signed under one says it already, but for one that lets back in someone the owner's list named,
 * with the key they had before they were taken out: written in as they are, the list would say
 * less than the owner's, no phone would take it, and nobody but the owner could change the
 * member list again.
 */
export function withOwnerAsChartered(roster: Roster, chartered: CanSee): Roster {
  const canSee = ownerCanSeeAmong(chartered, roster.members)
  return {
    ...roster,
    members: roster.members.map((m) => (m.id === roster.adminId ? { ...m, canSee } : m)),
  }
}

/** Whether two lists, neither naming anyone twice, name the same members, in any order. */
export const sameIds = (a: readonly MemberId[], b: readonly MemberId[]) =>
  a.length === b.length && a.every((id) => b.includes(id))
