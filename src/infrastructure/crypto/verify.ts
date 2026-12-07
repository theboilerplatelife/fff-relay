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
// that held are remembered, by everything that was checked, exactly. Enough for a full group's
// member list, list of admins and every admission there can be. Only what held is remembered, so
// nothing is ever taken that was not.
const MAX_REMEMBERED = 64
const held = new Set<string>()

/**
 * What a hybrid signature is checked over, as a SHA-256 hash of all of it, written as a JSON array
 * so that no two different sets of inputs can run together into one. A hash rather than the text,
 * which for a full member list is over 100 KB: the phone keeps 64 of them.
 */
const checkedOver = (context: SigningContext, signed: HybridSigned, keys: SigningKeys) =>
  hashText(
    JSON.stringify([
      context,
      keys.ed,
      keys.dsa,
      signed.signature,
      signed.pqSignature,
      signed.payload,
    ]),
  )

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
  const text = checkedOver(context, signed, keys)
  if (held.has(text)) return true
  if (!checkHybrid(context, signed, keys)) return false
  if (held.size >= MAX_REMEMBERED) held.delete(held.values().next().value ?? '')
  held.add(text)
  return true
}

function fingerprint(label: string, ...keys: readonly string[]): string {
  const parts = [utf8(`${label}\n`), ...keys.map(decodeBase64Url)]
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.length
  }
  return encodeBase64Url(sha256(joined))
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
