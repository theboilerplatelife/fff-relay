import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import {
  INVITE_ID_LABEL,
  MEMBER_ID_LABEL,
  SIGNING_CONTEXT,
  decodeBase64Url,
  encodeBase64Url,
  signingInput,
} from '@domain/index'
import type {
  HybridSigned,
  KeyBundle,
  ProtocolVerifier,
  Signed,
  SigningContext,
  SigningKeys,
} from '@domain/index'

const encoder = new TextEncoder()

export function utf8(text: string): Uint8Array {
  return encoder.encode(text)
}

export function hashText(text: string): string {
  return encodeBase64Url(sha256(utf8(text)))
}

/** Checks an Ed25519 signature. Malformed keys or signatures verify as false. */
export function verifySigned(context: SigningContext, signed: Signed, publicKey: string): boolean {
  try {
    return ed25519.verify(
      decodeBase64Url(signed.signature),
      utf8(signingInput(context, signed.payload)),
      decodeBase64Url(publicKey),
    )
  } catch {
    return false
  }
}

// A phone checks the same member list, and the admission each member's profile shows, again at
// every step of a sync, and ML-DSA-65 takes it some milliseconds each time: the last documents
// that held are remembered, by everything that was checked, exactly. Enough for three
// full groups' member lists, lists of admins and admissions, as many as a phone is in. Only what held is remembered, so
// nothing is ever taken that was not.
const MAX_REMEMBERED = 192

/** Everything a hybrid signature that held was checked over. */
interface Held {
  readonly context: SigningContext
  readonly signed: HybridSigned
  readonly ed: string
  readonly dsa: string
}
/**
 * What held, by its ML-DSA-65 signature. It is compared whole, as text: hashing it to compare a
 * hash took a phone longer than all the rest of checking one it remembers. Nearly all of it is
 * admissions of about 16 KB, so three full groups' come to about a megabyte.
 */
const held = new Map<string, Held>()

function isHeld(context: SigningContext, signed: HybridSigned, keys: SigningKeys): boolean {
  const known = held.get(signed.pqSignature)
  return (
    known !== undefined &&
    known.context === context &&
    known.ed === keys.ed &&
    known.dsa === keys.dsa &&
    known.signed.signature === signed.signature &&
    known.signed.payload === signed.payload
  )
}

/** Notes `value` under `key`, forgetting the first noted once there are `MAX_REMEMBERED`. */
function remember<T>(known: Map<string, T>, key: string, value: T): T {
  if (known.size >= MAX_REMEMBERED) known.delete(known.keys().next().value ?? '')
  known.set(key, value)
  return value
}

function checkHybrid(context: SigningContext, signed: HybridSigned, keys: SigningKeys): boolean {
  if (!verifySigned(context, signed, keys.ed)) return false
  try {
    return ml_dsa65.verify(
      decodeBase64Url(signed.pqSignature),
      utf8(signingInput(context, signed.payload)),
      decodeBase64Url(keys.dsa),
      { context: utf8(SIGNING_CONTEXT[context]) },
    )
  } catch {
    return false
  }
}

/**
 * Checks a document signed with both Ed25519 and ML-DSA-65 over the same labelled text, the label
 * also being ML-DSA's own context. True only if both signatures hold; malformed input is false.
 */
export function verifyHybrid(
  context: SigningContext,
  signed: HybridSigned,
  keys: SigningKeys,
): boolean {
  if (isHeld(context, signed, keys)) return true
  if (!checkHybrid(context, signed, keys)) return false
  // A pair-key message carries the key itself, and is checked only as it is fetched: never kept.
  if (context === 'pairKey') return true
  const { payload, signature, pqSignature } = signed
  const { ed, dsa } = keys
  remember(held, pqSignature, { context, signed: { payload, signature, pqSignature }, ed, dsa })
  return true
}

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

// The same members' and invites' keys are fingerprinted at every step of a sync too. A line break
// is in no key, so no two sets of keys run together into one.
const fingerprints = new Map<string, string>()

function fingerprint(label: string, ...keys: readonly string[]): string {
  const text = [label, ...keys].join('\n')
  return fingerprints.get(text) ?? remember(fingerprints, text, hashKeys(label, keys))
}

function hashKeys(label: string, keys: readonly string[]): string {
  return encodeBase64Url(sha256(joined(utf8(`${label}\n`), ...keys.map(decodeBase64Url))))
}

/**
 * A member's id: the SHA-256 fingerprint of their phone's three public keys, each of fixed length,
 * so that the id stands for exactly those keys.
 */
export function memberIdOf(bundle: KeyBundle): string {
  return fingerprint(MEMBER_ID_LABEL, bundle.ed, bundle.kem, bundle.dsa)
}

/** An invite's id: the fingerprint of its two public signing keys. */
export function inviteIdOf(keys: SigningKeys): string {
  return fingerprint(INVITE_ID_LABEL, keys.ed, keys.dsa)
}

/** What the domain needs to check who is in a group, for the relay, which has no seed. */
export const protocolVerifier: ProtocolVerifier = { verifyHybrid, memberIdOf, inviteIdOf }
