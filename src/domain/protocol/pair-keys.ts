import type { HybridSigned, SigningKeys } from '../schemas/crypto.schema'
import type { MessageKind } from '../schemas/message.schema'
import { pairKeyMessageSchema } from '../schemas/pair-key.schema'
import type { KeyId, PairKeyMessage } from '../schemas/pair-key.schema'
import { openSigned } from './verifier'
import type { ProtocolVerifier } from './verifier'

/** What a box sealed with a pair key says it is: its group, sender, recipient, kind and key. */
export interface PairBoxLabel {
  readonly groupId: string
  readonly from: string
  readonly to: string
  readonly kind: MessageKind | 'photo' | 'trail'
  readonly keyId: KeyId
}

/**
 * What a box sealed with a pair key is bound to, as associated data after `PAIR_BOX_CONTEXT`: its
 * group, sender, recipient, kind and key, one to a line. A box opens only as the very box it was
 * sealed as, so the relay cannot hand it to another member, file it under another kind or sender,
 * or move it into another group. Each is of fixed characters with no line break in it.
 */
export function pairBoxAssociated(box: PairBoxLabel): string {
  return [box.groupId, box.from, box.to, box.kind, box.keyId].join('\n')
}

/** Whom a pair-key message must be from and for, and which key the box that asked for it named. */
export interface PairKeyExpected {
  readonly groupId: string
  readonly from: string
  readonly to: string
  readonly keyId: KeyId
}

/**
 * A pair-key message that holds: it reads as one, it is from and for whom it is expected to be,
 * in this group, carries the key that was asked for, and both of its sender's signatures hold,
 * checked with the keys the group's member list holds for them. Null otherwise.
 */
export function openPairKeyMessage(
  signed: HybridSigned,
  expected: PairKeyExpected,
  senderKeys: SigningKeys,
  verifier: Pick<ProtocolVerifier, 'verifyHybrid'>,
): PairKeyMessage | null {
  return openSigned(
    signed,
    pairKeyMessageSchema,
    (m) =>
      m.groupId === expected.groupId &&
      m.from === expected.from &&
      m.to === expected.to &&
      m.keyId === expected.keyId &&
      verifier.verifyHybrid('pairKey', signed, senderKeys),
  )
}
