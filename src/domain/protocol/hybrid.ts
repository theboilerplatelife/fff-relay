/**
 * Protocol v2's post-quantum pieces: the labels a phone's seed is expanded under, and the sizes of
 * what that gives. Each phone has three keys from one seed: Ed25519, X-Wing (X25519 with
 * ML-KEM-768, which opens boxes) and ML-DSA-65 (which signs, beside Ed25519, who is in a group).
 * An invite has the two signing keys, from the seed its link carries. Boxes are sealed with a key
 * each sender keeps for each recipient (a pair key), which X-Wing and both signatures deliver.
 */

/** The HKDF-SHA256 labels under which a seed is expanded into each of its keys. */
export const KEY_LABEL = {
  ed25519: 'fff/v2/key/ed25519',
  xWing: 'fff/v2/key/x-wing',
  mlDsa65: 'fff/v2/key/ml-dsa-65',
  /** The pair key a phone seals the boxes it sends itself with, and its id (`ownPairKey`). */
  ownPairKey: 'fff/v2/key/own-pair',
  ownPairKeyId: 'fff/v2/key/own-pair-id',
} as const

/** A member's id: the SHA-256 fingerprint, under this label, of their phone's three public keys. */
export const MEMBER_ID_LABEL = 'fff/v2/id'

/** An invite's id: the SHA-256 fingerprint, under this label, of its two public signing keys. */
export const INVITE_ID_LABEL = 'fff/v2/invite'

/** The HKDF-SHA256 label turning an X-Wing shared secret into the key that seals one box. */
export const HYBRID_SEAL_CONTEXT = 'fff/v2/seal'

/**
 * The label every box sealed with a pair key carries in its associated data, before what the box
 * says it is (group, sender, recipient, kind, key): a box can be opened only as what it was
 * sealed as.
 */
export const PAIR_BOX_CONTEXT = 'fff/v2/box'

/** Sizes in bytes. */
export const HYBRID_BYTES = {
  ed25519PublicKey: 32,
  xWingPublicKey: 1_216,
  xWingCipherText: 1_120,
  mlDsa65PublicKey: 1_952,
  mlDsa65Signature: 3_309,
  pairKey: 32,
} as const
