import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js'
import { HYBRID_BYTES, WAKE_LABEL, decodeBase64Url, encodeBase64Url } from '@domain/index'
import type { WakeForwardingKey } from '@domain/index'
import { utf8 } from './verify'

// The one module the app and the relay share for sealing: the app seals a push token for FFF's
// forwarder, and the forwarder, which runs the relay's code, opens it. So it imports nothing of
// the app but the domain and `verify.ts` (`scripts/relay-closure.mjs`).

const SEED_BYTES = 32
const NONCE_BYTES = 24

/** A source of `length` cryptographically random bytes (`RandomBytes`, spelled out). */
type Random = (length: number) => Uint8Array

/** The byte strings one after another. */
export function joined(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const boxKey = (sharedSecret: Uint8Array, label: string) =>
  hkdf(sha256, sharedSecret, undefined, utf8(label), SEED_BYTES)

/**
 * A box only the holder of the X-Wing secret key for `publicKey` can open, and only by breaking
 * both X25519 and ML-KEM-768 can anyone else: X-Wing agrees a secret with the key, HKDF-SHA256
 * under `label` makes it the box's key, and XChaCha20-Poly1305 seals. Layout: encapsulation ‖
 * nonce ‖ ciphertext. Pair keys are sealed this way (`sealHybrid`), and push tokens for the
 * forwarder, each under a label of its own.
 */
export function sealToXWing(
  plaintext: string,
  publicKey: Uint8Array,
  label: string,
  randomBytes: Random,
): string {
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(
    publicKey,
    randomBytes(ml_kem768_x25519.lengths.msgRand ?? 2 * SEED_BYTES),
  )
  const nonce = randomBytes(NONCE_BYTES)
  const sealed = xchacha20poly1305(boxKey(sharedSecret, label), nonce).encrypt(utf8(plaintext))
  return encodeBase64Url(joined(cipherText, nonce, sealed))
}

/** What such a box holds, or null if it was not sealed for this key under `label`, or altered. */
export function openFromXWing(
  ciphertext: string,
  secretKey: Uint8Array,
  label: string,
): string | null {
  try {
    const bytes = decodeBase64Url(ciphertext)
    const encapsulation = bytes.subarray(0, HYBRID_BYTES.xWingCipherText)
    const nonce = bytes.subarray(
      HYBRID_BYTES.xWingCipherText,
      HYBRID_BYTES.xWingCipherText + NONCE_BYTES,
    )
    const body = bytes.subarray(HYBRID_BYTES.xWingCipherText + NONCE_BYTES)
    const sharedSecret = ml_kem768_x25519.decapsulate(encapsulation, secretKey)
    return new TextDecoder().decode(
      xchacha20poly1305(boxKey(sharedSecret, label), nonce).decrypt(body),
    )
  } catch {
    return null
  }
}

/** What the forwarder holds: its public key and id, and the secrets its seed expands into. */
export interface WakeForwarderKeys {
  readonly key: WakeForwardingKey
  /** Its X-Wing secret key, which opens the tokens sealed to `key`. */
  readonly secretKey: Uint8Array
  /** The key it hashes push tokens with (`wakeTokenTag`). */
  readonly tagKey: Uint8Array
}

/** A forwarder key's id: 16 bytes of a SHA-256 fingerprint of its public key. */
export function wakeKeyIdOf(publicKey: string): string {
  const fingerprint = sha256(joined(utf8(`${WAKE_LABEL.keyId}\n`), decodeBase64Url(publicKey)))
  return encodeBase64Url(fingerprint.subarray(0, HYBRID_BYTES.wakeKeyId))
}

/**
 * The forwarder's keys, from its 32-byte seed, each expanded under a label of its own as a phone's
 * are: the X-Wing key pair push tokens are sealed to, that key's id (16 bytes of a SHA-256
 * fingerprint of the public key), and the key it hashes push tokens with.
 */
export function wakeForwarderKeys(seed: Uint8Array): WakeForwarderKeys {
  if (seed.length !== SEED_BYTES) throw new Error('A forwarding seed is 32 bytes')
  const expand = (label: string) => hkdf(sha256, seed, undefined, utf8(label), SEED_BYTES)
  const { publicKey, secretKey } = ml_kem768_x25519.keygen(expand(WAKE_LABEL.xWing))
  const encoded = encodeBase64Url(publicKey)
  return {
    key: { keyId: wakeKeyIdOf(encoded), publicKey: encoded },
    secretKey,
    tagKey: expand(WAKE_LABEL.tokenTag),
  }
}

/** A push token (`wakeTokenSchema`, as JSON) sealed so that only the forwarder can open it. */
export function sealWakeToken(
  plaintext: string,
  forwarder: WakeForwardingKey,
  randomBytes: Random,
): string {
  return sealToXWing(plaintext, decodeBase64Url(forwarder.publicKey), WAKE_LABEL.seal, randomBytes)
}

/** What a sealed push token holds, or null if it was not sealed to these keys, or was altered. */
export function openWakeToken(sealed: string, keys: WakeForwarderKeys): string | null {
  return openFromXWing(sealed, keys.secretKey, WAKE_LABEL.seal)
}

/**
 * A keyed hash of a push token (HMAC-SHA256), by which the forwarder knows a phone it woke a
 * moment ago without keeping its token: nobody without the forwarder's seed can tell from it
 * which token it is, nor match it against tokens they know.
 */
export function wakeTokenTag(token: string, keys: WakeForwarderKeys): string {
  return encodeBase64Url(hmac(sha256, keys.tagKey, utf8(token)))
}
