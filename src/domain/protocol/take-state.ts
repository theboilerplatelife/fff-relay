import type { MemberId } from '../schemas/crypto.schema'
import type { GroupState } from '../schemas/roster.schema'
import { isSameStateVersion, mayReplaceState, verifyGroupState } from './group-state'
import type { VerifiedGroup } from './group-state'
import type { ProtocolVerifier } from './verifier'

/**
 * `next` checked, if a device holding `held` may take it in its place; null otherwise. The same
 * rule wherever a group's state is taken over one held: by every sync (`saveGroupCacheUnlessStale`)
 * and by a phone restored from a backup, which holds the state the backup was made with.
 *
 * Both must check against the owner's key. `next` must not hold an older list of admins than
 * `held`, and must be one that may replace it (`mayReplaceState`). At the very version held, it must
 * be the very member list held: a second one signed at that version is never taken, since this app
 * signs none (`publishRoster`), and one a relay kept back could list someone removed since.
 */
export function stateToTake(
  next: GroupState,
  held: GroupState,
  adminId: MemberId,
  verifier: ProtocolVerifier,
): VerifiedGroup | null {
  const saved = verifyGroupState(held, adminId, verifier, 0)
  if (!saved) return null
  const fresh = verifyGroupState(next, adminId, verifier, saved.charterVersion)
  if (!fresh || !mayReplaceState(fresh, saved)) return null
  const isSecond = isSameStateVersion(fresh, saved) && next.roster.payload !== held.roster.payload
  return isSecond ? null : fresh
}
