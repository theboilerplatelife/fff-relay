import { z } from 'zod'
import { coordinatesSchema, timestampSchema } from './common.schema'

export const locationSchema = z.object({
  coordinates: coordinatesSchema,
  recordedAt: timestampSchema,
  altitude: z.number().optional(),
  speed: z.number().nonnegative().optional(),
})
export type Location = z.infer<typeof locationSchema>

/**
 * When the last location this phone sent from its background task was taken: a time, never where.
 * The phone keeps it, encrypted for its own key, to know when the next is due; it is never sent.
 */
export const lastReportSchema = z.object({ recordedAt: timestampSchema })
export type LastReport = z.infer<typeof lastReportSchema>

const percentSchema = z.number().int().min(0).max(100)

/**
 * A phone's battery, as its location tells the people who may see it: how full, in whole percent,
 * and whether it is charging. It travels only inside the location, so pausing hides it too.
 */
export const batterySchema = z.object({
  percent: percentSchema,
  charging: z.boolean(),
})
export type Battery = z.infer<typeof batterySchema>

/**
 * A battery as a location message carries it: [percent, 1 while charging or 0]. Kept short
 * because every location carries one, and the box it is sealed in is always the same size.
 */
export const sharedBatterySchema = z.tuple([percentSchema, z.union([z.literal(0), z.literal(1)])])
export type SharedBattery = z.infer<typeof sharedBatterySchema>
