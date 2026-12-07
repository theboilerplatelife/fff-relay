import { z } from 'zod'

/**
 * The push services a relay can wake phones through. Only Expo's today: it holds the app's
 * Apple and Google credentials and passes each wake-up on to them.
 */
export const pushServiceSchema = z.enum(['expo'])
export type PushService = z.infer<typeof pushServiceSchema>

/**
 * Where the relay can wake a phone: its Expo push token, and whether it is an iPhone or an
 * Android phone, which decides how the wake-up is marked for delivery. The token names a
 * device to Expo, Apple or Google, not a person. A phone sends it only while its owner has an
 * alert turned on, and the wake-ups sent to it carry nothing.
 */
export const pushTokenSchema = z.object({
  service: z.literal('expo'),
  token: z.string().regex(/^Expo(nent)?PushToken\[[\w-]{8,128}\]$/),
  platform: z.enum(['ios', 'android']),
})
export type PushToken = z.infer<typeof pushTokenSchema>

/** Sets, or with null clears, where the relay may wake the calling member's phone. */
export const pushRequestSchema = z.object({ token: pushTokenSchema.nullable() })
export type PushRequest = z.infer<typeof pushRequestSchema>
