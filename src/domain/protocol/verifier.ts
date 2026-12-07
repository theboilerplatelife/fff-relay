import type { z } from 'zod'
import { parseJson } from '../encoding/json'
import type {
  GroupId,
  HybridSigned,
  InviteId,
  KeyBundle,
  MemberId,
  SigningKeys,
} from '../schemas/crypto.schema'
import { admissionSchema } from '../schemas/roster.schema'
import type { Admission } from '../schemas/roster.schema'
import type { SigningContext } from './signing'

/**
 * What checking who is in a group takes, and the domain cannot do itself: both signatures of a
 * document (true only if both hold), and the fingerprints that ids are. The app passes its
 * `CryptoProvider`; the relay, `verify.ts`.
 */
export interface ProtocolVerifier {
  readonly verifyHybrid: (
    context: SigningContext,
    signed: HybridSigned,
    keys: SigningKeys,
  ) => boolean
  readonly memberIdOf: (bundle: KeyBundle) => string
  readonly inviteIdOf: (keys: SigningKeys) => string
}

/**
 * Reads a signed JSON document. Returns null unless the text parses, matches
 * the schema, and `isAuthentic` accepts it.
 */
export function openSigned<T>(
  signed: { readonly payload: string },
  schema: z.ZodType<T>,
  isAuthentic: (document: T) => boolean,
): T | null {
  const parsed = schema.safeParse(parseJson(signed.payload))
  return parsed.success && isAuthentic(parsed.data) ? parsed.data : null
}

/**
 * An admission that holds: signed with both signatures of the invite whose keys it carries, those
 * keys fingerprinting to the invite it names, and the keys it admits fingerprinting to the member
 * it names. Null otherwise: nobody can let a device in under keys that are not its own, nor with
 * an invite they do not hold.
 */
export function openAdmission(signed: HybridSigned, verifier: ProtocolVerifier): Admission | null {
  return openSigned(
    signed,
    admissionSchema,
    (a) =>
      verifier.inviteIdOf(a.inviteKeys) === a.inviteId &&
      verifier.memberIdOf(a.keys) === a.memberId &&
      verifier.verifyHybrid('admission', signed, a.inviteKeys),
  )
}

/**
 * The id of the invite a member joined with, shown by the admission they keep: it must hold
 * (`openAdmission`), and be for this member in this group. Undefined when they show none that
 * holds, so nobody can claim an invite that let someone else in.
 */
export function inviteJoinedWith(
  admission: HybridSigned | undefined,
  memberId: MemberId,
  groupId: GroupId,
  verifier: ProtocolVerifier,
): InviteId | undefined {
  if (!admission) return undefined
  const opened = openAdmission(admission, verifier)
  return opened?.memberId === memberId && opened.groupId === groupId ? opened.inviteId : undefined
}
