import { z } from 'zod'
import { timestampSchema } from './common.schema'
import { memberIdSchema } from './crypto.schema'
import { stopNameSchema, stopSchema } from './stop.schema'

/**
 * The latest stop this device heard of from one member whose stops it alerts about: when it was,
 * whether they had left it, and the address looked up for its alert, if one was. No spot. Without
 * `latest`, they had made none when the alerts were turned on.
 */
export const stopHeardSchema = z.object({
  memberId: memberIdSchema,
  latest: z
    .object({
      start: timestampSchema,
      end: timestampSchema,
      left: z.literal(true).optional(),
      address: stopNameSchema.shape.name.optional(),
    })
    .optional(),
})
export type StopHeard = z.infer<typeof stopHeardSchema>

/**
 * A stop to tell of: they `stopped` and are there still, they `left` one, or `both`, where this
 * device first heard of it once it was over.
 */
export const stopEventSchema = stopSchema
  .pick({ start: true, end: true, startApprox: true, endApprox: true })
  .extend({ memberId: memberIdSchema, event: z.enum(['stopped', 'left', 'both']) })
export type StopEvent = z.infer<typeof stopEventSchema>

/**
 * What a tapped notification of a stop says it is about, beside its group: whose stop, and when it
 * began, to open that person's History on it.
 */
export const stopTapSchema = z.object({
  kind: z.literal('stop'),
  memberId: memberIdSchema,
  start: timestampSchema,
})
export type StopTap = z.infer<typeof stopTapSchema>
