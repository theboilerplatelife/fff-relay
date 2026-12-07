import { MAX_ROSTERS_PER_CHARTER } from '../constants'
import type { HybridSigned, KeyBundle, MemberId } from '../schemas/crypto.schema'
import { charterSchema, charterVersionOf, rosterSchema, signerOf } from '../schemas/roster.schema'
import type {
  Admission,
  CanSee,
  Charter,
  GroupState,
  Roster,
  RosterMember,
} from '../schemas/roster.schema'
import { isSameCanSee, saysOwnerAsChartered } from '../policy/owner-visibility'
import { resolveMembers, stateTag } from '../policy/roster-policy'
import { openAdmission, openSigned } from './verifier'
import type { ProtocolVerifier } from './verifier'

export interface VerifiedGroup {
  readonly roster: Roster
  readonly admissions: readonly Admission[]
  readonly members: readonly RosterMember[]
  readonly tag: string
  /** The admins the owner has named: none in a group whose owner has named nobody. */
  readonly admins: readonly MemberId[]
  /** The version of the owner's list of admins this was checked against: 0 with none. */
  readonly charterVersion: number
  /** The member list version that list of admins was signed on top of: 0 with none. */
  readonly basedOn: number
  /** Whom the owner can see, as that list of admins says: null with none. */
  readonly ownerCanSee: CanSee | null
}

/** The owner's list of admins, if the state carries one the owner signed. */
function openCharter(
  signed: HybridSigned | undefined,
  ownerId: MemberId,
  ownerKeys: KeyBundle,
  verifier: ProtocolVerifier,
): Charter | null {
  if (!signed) return null
  return openSigned(
    signed,
    charterSchema,
    (c) => c.ownerId === ownerId && verifier.verifyHybrid('charter', signed, ownerKeys),
  )
}

/** The keys a member list holds for `id`: none where it does not list them. */
function keysIn(roster: Roster, id: MemberId): KeyBundle | undefined {
  return roster.members.find((m) => m.id === id)?.keys
}

/**
 * Whether every member a list names carries the keys their id stands for. The keys a box is
 * sealed to, and a signature checked with, are taken from it: one entry with keys not its own
 * would let whoever made them read what is sealed to that member, or sign as them.
 */
function hasTrueKeys(roster: Roster, verifier: ProtocolVerifier): boolean {
  return roster.members.every((m) => verifier.memberIdOf(m.keys) === m.id)
}

/**
 * Whether a member list of this version can stand under a list of admins signed on top of the
 * member list `basedOn`: it comes after that one, and no more than `MAX_ROSTERS_PER_CHARTER`
 * after. The span is the same for every device and for the relay, whatever each holds, so no
 * admin can sign a version that some take and the owner's phone does not, and the furthest one
 * can go is a version the owner can still sign past.
 */
export function isUnderCharter(version: number, basedOn: number): boolean {
  const past = version - basedOn
  return past > 0 && past <= MAX_ROSTERS_PER_CHARTER
}

/**
 * Whether a member list can be trusted: it is for the owner this device pinned, it was signed
 * under the owner's list of admins as it stands (or is a plain list where there is none), its
 * version is one that list of admins allows, it holds every admin the owner named, it says of
 * the owner what that list says, and the owner or one of those admins signed it.
 *
 * Every list must hold every admin, the owner's own too. An admin's right to sign comes from the
 * owner's list of admins alone, so if a member list could drop an admin who is still named, they
 * could sign the next one and put themselves back. To take an admin out of the group, the owner
 * first takes them off the list of admins, which nobody else can sign and which never goes back.
 *
 * Whom the owner can see is the owner's alone to change, so it is checked against the list of
 * admins, whoever signed the member list: an admin's list that changes it is not trusted, and
 * the owner changes it by signing a new list of admins with the member list.
 *
 * Its signer's keys are the ones it lists for them, which `hasTrueKeys` has checked are theirs.
 */
function isTrustedRoster(
  roster: Roster,
  signed: HybridSigned,
  ownerId: MemberId,
  charter: Charter | null,
  verifier: ProtocolVerifier,
): boolean {
  if (roster.adminId !== ownerId) return false
  // One signed under another version of the list of admins is not for this one: an admin's
  // member list falls with the list of admins that let them sign it.
  if (charterVersionOf(roster) !== (charter?.version ?? 0)) return false
  if (charter && !isUnderCharter(roster.version, charter.basedOn)) return false
  const admins = charter?.admins ?? []
  if (!admins.every((id) => roster.members.some((m) => m.id === id))) return false
  if (charter && !saysOwnerAsChartered(roster, charter.ownerCanSee)) return false
  const signer = signerOf(roster)
  if (signer !== ownerId && !admins.includes(signer)) return false
  const signerKeys = keysIn(roster, signer)
  return signerKeys !== undefined && verifier.verifyHybrid('roster', signed, signerKeys)
}

/** Where a group's state stands: under which list of admins, at which member list. */
type Standing = Pick<VerifiedGroup, 'charterVersion'> & {
  readonly roster: Pick<Roster, 'version'>
}

/**
 * A standing, with what its list of admins says: who they are, whom the owner can see, and what
 * it was signed on.
 */
type Chartered = Standing & Pick<VerifiedGroup, 'basedOn' | 'admins' | 'ownerCanSee'>

/** Whether two lists of admins say the same of whom the owner can see; none says nothing. */
function isSameOwnerCanSee(a: CanSee | null, b: CanSee | null): boolean {
  return a === null || b === null ? a === b : isSameCanSee(a, b)
}

/** Whether two states stand at the same list of admins and the same member list version. */
export function isSameStateVersion(a: Standing, b: Standing): boolean {
  return a.charterVersion === b.charterVersion && a.roster.version === b.roster.version
}

/**
 * Whether a group's state may take the place of the one a device or relay holds.
 *
 * Neither the owner's list of admins nor the member list ever goes back. A new list of admins
 * must have been signed on top of the member list held, or a later one (`basedOn`): the owner
 * signs it on top of the list their phone holds, and if that is not the newest (an admin
 * removed someone and the owner's phone was never told), the member lists under it would bring
 * that person back with nobody having chosen to. So it is refused, with every member list
 * under it, and the owner's phone has to read the newest and sign again.
 *
 * Nor is a second list of admins taken at the version of the one held: the same version must
 * name the same admins, and say the same of whom the owner can see, on top of the same member
 * list. The owner's phone signs one list at each version (`publishRoster`); a different one would
 * be a list it signed and never knew to have been kept, which could name an admin the owner has
 * since removed, or say what the owner has since changed.
 *
 * How far ahead a member list is does not count here. What bounds it is the span its list of
 * admins allows (`isUnderCharter`), which is checked before a state gets this far and does not
 * depend on what the device holds: a device that was away takes whatever is newest.
 */
export function mayReplaceState(next: Chartered, held: Chartered): boolean {
  if (next.charterVersion < held.charterVersion) return false
  if (next.charterVersion > held.charterVersion) return next.basedOn >= held.roster.version
  const isSameCharter =
    next.basedOn === held.basedOn &&
    next.admins.length === held.admins.length &&
    next.admins.every((id, at) => id === held.admins[at]) &&
    isSameOwnerCanSee(next.ownerCanSee, held.ownerCanSee)
  return isSameCharter && next.roster.version >= held.roster.version
}

/**
 * Checks a group's state as served by a relay. Every member the list names must carry the keys
 * their id stands for. The member list must be signed by the expected owner, or by an admin named
 * in a list the owner signed (`charterSchema`), and hold every admin that list names; the owner's
 * list of admins is checked with the keys the member list holds for the owner, which fingerprint
 * to the id this device pinned. Each admission must hold (`openAdmission`); those that do not are
 * ignored. Returns null if the member list cannot be trusted, or if the owner's list of admins is
 * older than `charterFloor`: the newest this device has seen, or for a device that is joining,
 * the one its invite was made under. An admin the owner removed could otherwise be brought back
 * with the list that named them. Every caller says what its floor is: 0 only where it reads back
 * what it saved itself, or keeps no floor.
 */
export function verifyGroupState(
  state: GroupState,
  adminId: MemberId,
  verifier: ProtocolVerifier,
  charterFloor: number,
): VerifiedGroup | null {
  const roster = openSigned(state.roster, rosterSchema, (r) => hasTrueKeys(r, verifier))
  const ownerKeys = roster ? keysIn(roster, adminId) : undefined
  if (!roster || !ownerKeys) return null
  const signedCharter = openCharter(state.charter, adminId, ownerKeys, verifier)
  const charter = signedCharter?.groupId === roster.groupId ? signedCharter : null
  if (!isTrustedRoster(roster, state.roster, adminId, charter, verifier)) return null
  const charterVersion = charter?.version ?? 0
  if (charterVersion < charterFloor) return null
  const admissions = state.admissions.flatMap((signed) => {
    const admission = openAdmission(signed, verifier)
    return admission ? [admission] : []
  })
  return {
    roster,
    admissions,
    members: resolveMembers(roster, admissions),
    tag: stateTag(roster.version, state.admissions.length, charterVersion),
    admins: charter?.admins ?? [],
    charterVersion,
    basedOn: charter?.basedOn ?? 0,
    ownerCanSee: charter?.ownerCanSee ?? null,
  }
}
