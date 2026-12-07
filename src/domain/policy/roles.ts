import type { MemberId } from '../schemas/crypto.schema'
import type { Role } from '../schemas/member.schema'

/**
 * Who runs a group, and what the owner lets each admin do with locks. The owner and the admins
 * come from what the owner signed for everyone to check (`verifyGroupState`). The two lists
 * about locks come sealed, with the owner's settings: the relay is told who the admins are, and
 * nothing about locks.
 */
export interface GroupRoles {
  readonly ownerId: MemberId
  readonly admins: readonly MemberId[]
  /** The admins who may set and lift locks on other members' phones. */
  readonly lockHolders: readonly MemberId[]
  /** The admins whose own phones cannot be locked. Every other admin's can. */
  readonly lockExempt: readonly MemberId[]
}

export function roleOf(id: MemberId, roles: Pick<GroupRoles, 'ownerId' | 'admins'>): Role {
  if (id === roles.ownerId) return 'owner'
  return roles.admins.includes(id) ? 'admin' : 'member'
}

/** Whether they run the group: invite, remove, set who sees whom, places and names. */
export function isAdminOf(id: MemberId, roles: Pick<GroupRoles, 'ownerId' | 'admins'>): boolean {
  return roleOf(id, roles) !== 'member'
}

/**
 * Whether they may set and lift locks: the owner, and an admin the owner lets. Being on the
 * owner's list of lock holders gives a member who is not an admin nothing.
 */
export function mayManageLocks(id: MemberId, roles: GroupRoles): boolean {
  const role = roleOf(id, roles)
  return role === 'owner' || (role === 'admin' && roles.lockHolders.includes(id))
}

/**
 * Whether a lock can be set on their phone at all: never the owner's, an admin's unless the
 * owner exempted them, and any member's.
 */
export function isLockable(id: MemberId, roles: GroupRoles): boolean {
  const role = roleOf(id, roles)
  return role === 'member' || (role === 'admin' && !roles.lockExempt.includes(id))
}

/**
 * Whether `actor` may set or lift a lock on `target`. Nobody changes a lock on their own phone,
 * whatever else they may do: a lock that its holder could lift would hold nothing.
 */
export function mayChangeLockOn(actor: MemberId, target: MemberId, roles: GroupRoles): boolean {
  return actor !== target && mayManageLocks(actor, roles) && isLockable(target, roles)
}
