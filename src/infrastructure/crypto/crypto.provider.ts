import type {
  HybridSigned,
  KeyBundle,
  SealingKey,
  Signed,
  SigningContext,
  SigningKeys,
  WakeForwardingKey,
} from '@domain/index'

/**
 * All cryptography the app needs. Keys, signatures, and ciphertext cross this
 * boundary as unpadded base64url strings; plaintext as ordinary strings.
 *
 * Each phone's seed gives three keys (protocol v2): Ed25519, X-Wing (X25519 and ML-KEM-768) and
 * ML-DSA-65. Who is in a group, and each pair key, is signed with both signature keys
 * (`signHybrid`); a request to the relay with Ed25519 alone (`sign`). A pair key is sealed with
 * X-Wing to its one recipient (`sealHybrid`), and every box with a pair key (`sealWithKey`).
 */
export interface CryptoProvider {
  /** A new 32-byte secret from which a device's or an invite's keys are derived. */
  generateSeed(): string
  /** A new random 16-byte identifier. */
  randomId(): string
  /** Signs with Ed25519 alone, with the key the seed's bundle names `ed`. */
  sign(context: SigningContext, payload: string, seed: string): Signed
  hash(text: string): string
  /** Six random words to lock a backup with (`BACKUP_PASSPHRASE_WORDS`). */
  newPassphrase(): string
  /**
   * A backup file: `plaintext` encrypted under a key derived from `passphrase` with scrypt. Taking
   * a second or so on a phone, it does not hold up the screen.
   */
  sealWithPassphrase(plaintext: string, passphrase: string): Promise<string>
  /** What such a file holds; null when the passphrase is wrong, or the text is not one. */
  openWithPassphrase(sealed: string, passphrase: string): Promise<string | null>

  /** A phone's three public keys. */
  keyBundle(seed: string): KeyBundle
  /** An invite's two public signing keys, from the seed its link carries. */
  signingKeys(seed: string): SigningKeys
  /** A member's id: the fingerprint of their three public keys. */
  memberIdOf(bundle: KeyBundle): string
  /** An invite's id: the fingerprint of its two public signing keys. */
  inviteIdOf(keys: SigningKeys): string
  /** Signs with Ed25519 and ML-DSA-65 together. */
  signHybrid(context: SigningContext, payload: string, seed: string): HybridSigned
  /** True only if both signatures hold. */
  verifyHybrid(context: SigningContext, signed: HybridSigned, keys: SigningKeys): boolean
  /** Seals with X-Wing (X25519 and ML-KEM-768) to the recipient's keys. */
  sealHybrid(plaintext: string, recipient: KeyBundle): string
  /** Returns null if the box was not sealed for this seed or was altered. */
  openHybrid(ciphertext: string, seed: string): string | null
  /** A new 32-byte key for sealing what this phone sends one other: a pair key. */
  newPairKey(): string
  /**
   * The pair key this phone seals what it sends itself with, and its id: derived from its seed, so
   * a phone restored from a backup opens what it sealed before.
   */
  ownPairKey(seed: string): SealingKey
  /**
   * The key this phone seals what it keeps in its own storage with (`sealForSelf`): derived from
   * its seed, and never sent to anyone.
   */
  ownStateKey(seed: string): string
  /** XChaCha20-Poly1305 under a pair key, or this phone's own, with `associated` (what the box is) bound in. */
  sealWithKey(plaintext: string, key: string, associated: string): string
  /** Returns null if the key, the box or `associated` differ from the sealing. */
  openWithKey(ciphertext: string, key: string, associated: string): string | null
  /**
   * A push token (`WakeToken`, as JSON) sealed with X-Wing so that only FFF's wake-up forwarder,
   * which holds the secret key for `forwarder`, can open it: what a relay without push access of
   * its own is given to have the phone woken.
   */
  sealWakeToken(plaintext: string, forwarder: WakeForwardingKey): string
}
