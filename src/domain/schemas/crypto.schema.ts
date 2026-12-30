import { z } from 'zod'
import {
  MAX_CIPHERTEXT_LENGTH,
  MAX_ROSTER_PAYLOAD_LENGTH,
  MAX_SETTINGS_CIPHERTEXT_LENGTH,
  MAX_SIGNED_PAYLOAD_LENGTH,
} from '../constants'
import { HYBRID_BYTES } from '../protocol/hybrid'

/** 32 bytes as unpadded base64url: an Ed25519 key, a seed, or a SHA-256 fingerprint. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/
/** 64 bytes as unpadded base64url. */
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/
/** 16 bytes as unpadded base64url. */
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/
/** Any number of bytes as unpadded base64url. */
export const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

/** An Ed25519 public key. */
export const publicKeySchema = z.string().regex(KEY_PATTERN)
export type PublicKey = z.infer<typeof publicKeySchema>

/**
 * A member's id: the SHA-256 fingerprint of their phone's three public keys (`memberIdOf`), so that
 * it stands for those keys and no others. Where the keys travel with it, the id is checked against
 * them before either is used.
 */
export const memberIdSchema = z.string().regex(KEY_PATTERN)
export type MemberId = z.infer<typeof memberIdSchema>

/** An invite's id: the SHA-256 fingerprint of its two public signing keys (`inviteIdOf`). */
export const inviteIdSchema = z.string().regex(KEY_PATTERN)
export type InviteId = z.infer<typeof inviteIdSchema>

/** Whom a lock decision is about: a member's id, or an open invite's for whoever joins with it. */
export const lockKeySchema = z.string().regex(KEY_PATTERN)
export type LockKey = z.infer<typeof lockKeySchema>

export const secretSeedSchema = z.string().regex(KEY_PATTERN)
export type SecretSeed = z.infer<typeof secretSeedSchema>

export const groupIdSchema = z.string().regex(ID_PATTERN)
export type GroupId = z.infer<typeof groupIdSchema>

export const randomIdSchema = z.string().regex(ID_PATTERN)

export const signatureSchema = z.string().regex(SIGNATURE_PATTERN)

export const ciphertextSchema = z.string().regex(BASE64URL_PATTERN).max(MAX_CIPHERTEXT_LENGTH)
/** A sealed box as long as the longest there may be, which only the settings are. */
export const longCiphertextSchema = z
  .string()
  .regex(BASE64URL_PATTERN)
  .max(MAX_SETTINGS_CIPHERTEXT_LENGTH)
export type Ciphertext = z.infer<typeof ciphertextSchema>

/** Exactly `bytes` bytes as unpadded base64url. */
export function base64UrlOf(bytes: number) {
  return z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${String(Math.ceil((bytes * 4) / 3))}}$`))
}

/** An X-Wing public key: what a box for this phone is sealed to. */
export const xWingPublicKeySchema = base64UrlOf(HYBRID_BYTES.xWingPublicKey)
/** An ML-DSA-65 public key. */
export const mlDsaPublicKeySchema = base64UrlOf(HYBRID_BYTES.mlDsa65PublicKey)
/** An ML-DSA-65 signature. */
export const mlDsaSignatureSchema = base64UrlOf(HYBRID_BYTES.mlDsa65Signature)

/** The two keys that sign who is in a group, together: an invite has these and nothing else. */
export const signingKeysSchema = z.object({
  ed: publicKeySchema,
  dsa: mlDsaPublicKeySchema,
})
export type SigningKeys = z.infer<typeof signingKeysSchema>

/**
 * A phone's three public keys. Its member id is their fingerprint, so nobody can swap one of them
 * without making it a different member.
 */
export const keyBundleSchema = signingKeysSchema.extend({ kem: xWingPublicKeySchema })
export type KeyBundle = z.infer<typeof keyBundleSchema>

/** The 32-byte key one phone keeps for sealing what it sends one other: a pair key. */
export const pairKeySchema = base64UrlOf(HYBRID_BYTES.pairKey)

/**
 * A JSON document carried as the exact text that was signed, plus its Ed25519 signature: what a
 * relay request is signed with. Who is in a group, and each pair key, is signed twice over
 * (`HybridSigned`).
 */
export const signedSchema = z.object({
  payload: z.string().min(2).max(MAX_SIGNED_PAYLOAD_LENGTH),
  signature: signatureSchema,
})
export type Signed = z.infer<typeof signedSchema>

/**
 * A document signed twice over the same text, with Ed25519 and with ML-DSA-65. It is good only if
 * both signatures are: one broken algorithm is not enough to forge it.
 */
export const hybridSignedSchema = signedSchema.extend({ pqSignature: mlDsaSignatureSchema })
export type HybridSigned = z.infer<typeof hybridSignedSchema>

/**
 * A member list, signed twice over like any other document about who is in a group, but longer:
 * every member carries their phone's three public keys (`MAX_ROSTER_PAYLOAD_LENGTH`).
 */
export const signedRosterSchema = hybridSignedSchema.extend({
  payload: z.string().min(2).max(MAX_ROSTER_PAYLOAD_LENGTH),
})
