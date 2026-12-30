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
  /** The key a phone seals what it keeps about itself and its group with (`ownStateKey`). */
  ownState: 'fff/v2/key/own-state',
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

/**
 * Wake-up forwarding. A phone on a relay without push access of its own seals its push token
 * with X-Wing to FFF's forwarder, whose public key is built into the app, and the relay passes
 * the sealed token on when the phone is to be woken. The forwarder's one seed is expanded under
 * these labels, as a phone's is under `KEY_LABEL`.
 */
export const WAKE_LABEL = {
  /** The forwarder's X-Wing key, which push tokens are sealed to. */
  xWing: 'fff/v2/wake/x-wing',
  /** The key it hashes push tokens with, to know one again without keeping it. */
  tokenTag: 'fff/v2/wake/token-tag',
  /** Its key's id: a SHA-256 fingerprint of the public key, under this label. */
  keyId: 'fff/v2/wake/key-id',
  /** The HKDF-SHA256 label turning an X-Wing shared secret into the key that seals one token. */
  seal: 'fff/v2/wake/seal',
} as const

/** Sizes in bytes. */
export const HYBRID_BYTES = {
  xWingPublicKey: 1_216,
  xWingCipherText: 1_120,
  mlDsa65PublicKey: 1_952,
  mlDsa65Signature: 3_309,
  pairKey: 32,
  wakeKeyId: 16,
  /** What sealing adds to a push token: X-Wing's ciphertext, a 24-byte nonce and a 16-byte tag. */
  sealedWakeTokenOverhead: 1_160,
} as const
