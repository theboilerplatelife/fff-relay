import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import {
  HYBRID_SEAL_CONTEXT,
  KEY_LABEL,
  PAIR_BOX_CONTEXT,
  SIGNING_CONTEXT,
  decodeBase64Url,
  encodeBase64Url,
  signingInput,
} from '@domain/index'
import type {
  HybridSigned,
  KeyBundle,
  SealingKey,
  Signed,
  SigningContext,
  SigningKeys,
} from '@domain/index'
import { utf8, joined } from './verify'
import { openFromXWing, sealToXWing } from './wake-seal'
import type { RandomBytes } from './wake-seal'

const SEED_BYTES = 32
const ID_BYTES = 16
const NONCE_BYTES = 24

interface SecretKeys {
  readonly edSeed: Uint8Array
  readonly kemSecret: Uint8Array
  readonly dsaSecret: Uint8Array
  readonly bundle: KeyBundle
}

/** One key's 32-byte seed, expanded from the phone's seed under that key's own label. */
function expand(seed: Uint8Array, label: string): Uint8Array {
  return hkdf(sha256, seed, undefined, utf8(label), SEED_BYTES)
}

// Making an ML-DSA key pair takes a phone some milliseconds, and a sync needs the same few seeds
// again and again: the last ones made are kept, as the seeds themselves already are in memory. A
// phone has its own seed, and those of the few invites it makes.
const MAX_REMEMBERED = 16
const remembered = new Map<string, SecretKeys>()

function secretKeys(seed: string): SecretKeys {
  const known = remembered.get(seed)
  if (known) return known
  const bytes = decodeBase64Url(seed)
  const edSeed = expand(bytes, KEY_LABEL.ed25519)
  const kem = ml_kem768_x25519.keygen(expand(bytes, KEY_LABEL.xWing))
  const dsa = ml_dsa65.keygen(expand(bytes, KEY_LABEL.mlDsa65))
  const keys: SecretKeys = {
    edSeed,
    kemSecret: kem.secretKey,
    dsaSecret: dsa.secretKey,
    bundle: {
      ed: encodeBase64Url(ed25519.getPublicKey(edSeed)),
      kem: encodeBase64Url(kem.publicKey),
      dsa: encodeBase64Url(dsa.publicKey),
    },
  }
  if (remembered.size >= MAX_REMEMBERED) remembered.delete(remembered.keys().next().value ?? '')
  remembered.set(seed, keys)
  return keys
}

/** A phone's three public keys, from its seed. */
export function keyBundleFromSeed(seed: string): KeyBundle {
  return secretKeys(seed).bundle
}

/** The two public signing keys an invite's seed gives: the same as a phone's, without X-Wing. */
export function signingKeysFromSeed(seed: string): SigningKeys {
  const { ed, dsa } = secretKeys(seed).bundle
  return { ed, dsa }
}

/**
 * Signs the labelled text with Ed25519 alone, with the key of the seed's bundle (`bundle.ed`): a
 * message in a box, and a request to the relay. Needs no ML-DSA key, so it makes none.
 */
export function signEd25519(context: SigningContext, payload: string, seed: string): Signed {
  const edSeed = expand(decodeBase64Url(seed), KEY_LABEL.ed25519)
  const message = utf8(signingInput(context, payload))
  return { payload, signature: encodeBase64Url(ed25519.sign(message, edSeed)) }
}

/** Signs the labelled text with Ed25519 and with ML-DSA-65, whose context is the same label. */
export function signHybrid(
  context: SigningContext,
  payload: string,
  seed: string,
  randomBytes: RandomBytes,
): HybridSigned {
  const keys = secretKeys(seed)
  const message = utf8(signingInput(context, payload))
  return {
    payload,
    signature: encodeBase64Url(ed25519.sign(message, keys.edSeed)),
    pqSignature: encodeBase64Url(
      ml_dsa65.sign(message, keys.dsaSecret, {
        context: utf8(SIGNING_CONTEXT[context]),
        extraEntropy: randomBytes(SEED_BYTES),
      }),
    ),
  }
}

/**
 * A box only the holder of `recipient`'s seed can open, and only by breaking both X25519 and
 * ML-KEM-768 can anyone else: X-Wing agrees a secret with the recipient's key, HKDF-SHA256 makes
 * it the box's key, and XChaCha20-Poly1305 seals (`sealToXWing`, under `HYBRID_SEAL_CONTEXT`).
 * Layout: encapsulation ‖ nonce ‖ ciphertext.
 */
export function sealHybrid(
  plaintext: string,
  recipient: KeyBundle,
  randomBytes: RandomBytes,
): string {
  return sealToXWing(plaintext, decodeBase64Url(recipient.kem), HYBRID_SEAL_CONTEXT, randomBytes)
}

/** What a box holds, or null if it was not sealed for this seed or was altered. */
export function openHybrid(ciphertext: string, seed: string): string | null {
  try {
    return openFromXWing(ciphertext, secretKeys(seed).kemSecret, HYBRID_SEAL_CONTEXT)
  } catch {
    return null
  }
}

/**
 * The pair key a phone seals the boxes it sends itself with (its copy of the group's settings
 * comes back to it this way), and that key's id: both expanded from its seed under labels of
 * their own, so a phone restored from a backup of the seed still opens them.
 */
export function ownPairKeyFromSeed(seed: string): SealingKey {
  const bytes = decodeBase64Url(seed)
  return {
    keyId: encodeBase64Url(expand(bytes, KEY_LABEL.ownPairKeyId).subarray(0, ID_BYTES)),
    key: encodeBase64Url(expand(bytes, KEY_LABEL.ownPairKey)),
  }
}

const ownStateKeys = new Map<string, string>()

/**
 * The key a phone seals what it keeps in its own storage with: expanded from its seed under a
 * label of its own, and kept in memory, as the seed's other keys are (`secretKeys`), since a sync
 * reads and writes that storage a dozen times.
 */
export function ownStateKeyFromSeed(seed: string): string {
  const known = ownStateKeys.get(seed)
  if (known !== undefined) return known
  const key = encodeBase64Url(expand(decodeBase64Url(seed), KEY_LABEL.ownState))
  if (ownStateKeys.size >= MAX_REMEMBERED) {
    ownStateKeys.delete(ownStateKeys.keys().next().value ?? '')
  }
  ownStateKeys.set(seed, key)
  return key
}

/**
 * A box sealed with a pair key: XChaCha20-Poly1305 under a random nonce, with `associated` (what
 * the box says it is) bound in, so it opens only with that key and as that box. Layout: nonce ‖
 * ciphertext.
 */
export function sealWithKey(
  plaintext: string,
  key: string,
  associated: string,
  randomBytes: RandomBytes,
): string {
  const nonce = randomBytes(NONCE_BYTES)
  const aad = utf8(`${PAIR_BOX_CONTEXT}\n${associated}`)
  const sealed = xchacha20poly1305(decodeBase64Url(key), nonce, aad).encrypt(utf8(plaintext))
  return encodeBase64Url(joined(nonce, sealed))
}

/** What a box sealed with this key holds, or null if the key, the box or `associated` differ. */
export function openWithKey(ciphertext: string, key: string, associated: string): string | null {
  try {
    const bytes = decodeBase64Url(ciphertext)
    const aad = utf8(`${PAIR_BOX_CONTEXT}\n${associated}`)
    const cipher = xchacha20poly1305(decodeBase64Url(key), bytes.subarray(0, NONCE_BYTES), aad)
    return new TextDecoder().decode(cipher.decrypt(bytes.subarray(NONCE_BYTES)))
  } catch {
    return null
  }
}
