import { z } from 'zod'
import { HYBRID_BYTES } from '../protocol/hybrid'
import { MAX_SEALED_WAKE_TOKEN_LENGTH } from '../wake.constants'
import { timestampSchema } from './common.schema'

/**
 * The push services a relay can wake phones through itself, as its sync answer lists them
 * (`push`). Only Expo's today: it holds the app's Apple and Google credentials and passes each
 * wake-up on to them. This list stays as it is: a build that met a value it does not know here
 * would take the whole sync answer for a broken one. A relay that forwards wake-ups says so in
 * a field of its own (`forwards`).
 */
export const pushServiceSchema = z.enum(['expo'])
export type PushService = z.infer<typeof pushServiceSchema>

/** A phone's Expo push token: an address for it at Expo, which names a device, not a person. */
export const expoPushTokenTextSchema = z.string().regex(/^Expo(nent)?PushToken\[[\w-]{8,128}\]$/)

/** Whether a phone is an iPhone or an Android phone, which decides how a wake-up is marked. */
export const pushPlatformSchema = z.enum(['ios', 'android'])

/**
 * Where a relay with push access of its own can wake a phone: its Expo push token, and its
 * platform. A phone sends it only while its owner has an alert turned on, and the wake-ups sent
 * to it carry nothing.
 */
export const expoPushTokenSchema = z.object({
  service: z.literal('expo'),
  token: expoPushTokenTextSchema,
  platform: pushPlatformSchema,
})
export type ExpoPushToken = z.infer<typeof expoPushTokenSchema>

/** Names the forwarder's key a token was sealed to: 16 bytes of its fingerprint. */
export const wakeKeyIdSchema = z
  .string()
  .regex(new RegExp(`^[A-Za-z0-9_-]{${String(Math.ceil((HYBRID_BYTES.wakeKeyId * 4) / 3))}}$`))

/** An X-Wing box only the forwarder can open, as unpadded base64url (`sealWakeToken`). */
export const sealedWakeTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .min(Math.ceil((HYBRID_BYTES.sealedWakeTokenOverhead * 4) / 3))
  .max(MAX_SEALED_WAKE_TOKEN_LENGTH)

/**
 * Where a relay without push access of its own can have a phone woken: its push token sealed
 * with X-Wing to FFF's forwarder (`wakeTokenSchema` is what is inside), and which of the
 * forwarder's keys it was sealed to. The relay keeps and forwards it and cannot read it.
 */
export const forwardedPushTokenSchema = z.object({
  service: z.literal('forwarded'),
  keyId: wakeKeyIdSchema,
  sealed: sealedWakeTokenSchema,
})
export type ForwardedPushToken = z.infer<typeof forwardedPushTokenSchema>

/** Where a relay may wake a phone: directly through Expo, or through FFF's forwarder. */
export const pushTokenSchema = z.discriminatedUnion('service', [
  expoPushTokenSchema,
  forwardedPushTokenSchema,
])
export type PushToken = z.infer<typeof pushTokenSchema>
/** How a relay can wake a phone: with a push token it holds, or one sealed for the forwarder. */
export type WakeService = PushToken['service']

/** Sets, or with null clears, where the relay may wake the calling member's phone. */
export const pushRequestSchema = z.object({ token: pushTokenSchema.nullable() })
export type PushRequest = z.infer<typeof pushRequestSchema>

/**
 * What a phone seals for the forwarder: its push token, its platform, and when it sealed them,
 * so that the forwarder refuses one sealed long ago (`WAKE_TOKEN_MAX_AGE_MS`).
 */
export const wakeTokenSchema = z.object({
  token: expoPushTokenTextSchema,
  platform: pushPlatformSchema,
  sealedAt: timestampSchema,
})
export type WakeToken = z.infer<typeof wakeTokenSchema>

/** The forwarder's public key, as built into the app, and its id. */
export const wakeForwardingKeySchema = z.object({
  keyId: wakeKeyIdSchema,
  publicKey: z
    .string()
    .regex(
      new RegExp(`^[A-Za-z0-9_-]{${String(Math.ceil((HYBRID_BYTES.xWingPublicKey * 4) / 3))}}$`),
    ),
})
export type WakeForwardingKey = z.infer<typeof wakeForwardingKeySchema>

/**
 * What became of a wake-up. `gone` means the token no longer reaches a phone (the app was
 * removed, the token was replaced, or the forwarder will never send to what it was given), so
 * the relay forgets it.
 */
export const wakeOutcomeSchema = z.enum(['sent', 'gone', 'failed'])
export type WakeOutcome = z.infer<typeof wakeOutcomeSchema>

/** A relay asking the forwarder to wake one phone: the sealed token, as the phone gave it. */
export const forwardRequestSchema = forwardedPushTokenSchema.omit({ service: true })
export type ForwardRequest = z.infer<typeof forwardRequestSchema>

/** The forwarder's answer. */
export const forwardResponseSchema = z.object({ outcome: wakeOutcomeSchema })
export type ForwardResponse = z.infer<typeof forwardResponseSchema>
