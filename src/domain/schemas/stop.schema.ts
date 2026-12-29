import { z } from 'zod'
import {
  MAX_EPOCH_MINUTES,
  MAX_SHARED_STOPS,
  MAX_SHARED_STOP_NAME_LENGTH,
  MAX_STOP_MINUTES,
  MAX_STOP_NAME_LENGTH,
} from '../where-been.constants'
import { timestampSchema } from './common.schema'

/** A point on the map, without how sure the phone was of it: where a stop or a stay is. */
export const spotSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
})
export type Spot = z.infer<typeof spotSchema>

/**
 * A name a stop was given, from what is there (`stopChoicesUseCase`): a `place` picked as where
 * its person was, or the `address` nearby.
 */
export const stopNameSchema = z.object({
  name: z.string().min(1).max(MAX_STOP_NAME_LENGTH),
  named: z.enum(['place', 'address']),
})
export type StopName = z.infer<typeof stopNameSchema>

/**
 * Somewhere a phone stayed within `STOP_RADIUS_METERS` for `STOP_MIN_MS` or more, outside the
 * group's places: where (the middle of its locations), from when, until when. Where the phone saw
 * nothing for longer than `VISIT_GAP_MS` before it was first seen there, it got there `by` the
 * start; where it saw nothing for as long before it was next seen away, it left `after` the end.
 */
export const stopSchema = z.object({
  at: spotSchema,
  start: timestampSchema,
  end: timestampSchema,
  startApprox: z.literal('by').optional(),
  endApprox: z.literal('after').optional(),
  /** Still there, as of `end`: the stay goes on. */
  open: z.literal(true).optional(),
  /**
   * What this phone's person calls the spot, picked from what "What's here?" found there
   * (`nameStopUseCase`).
   */
  name: stopNameSchema.shape.name.optional(),
  /**
   * How `name` was picked. Absent on one kept by a build that asked the phone's geocoder for a
   * single name and said it was never sent: such a name stays on this phone (`stopNamesToShare`).
   */
  named: stopNameSchema.shape.named.optional(),
  /** On another member's stop: what that member calls it, as their phone told it. */
  told: stopNameSchema.optional(),
})
export type Stop = z.infer<typeof stopSchema>

/**
 * What a build from before places were offered kept as a stop's name where it found none: read as
 * no name (`stopCalled`), and no longer written.
 */
export const NO_STOP_NAME = 'No name found'

/** A stay under way: where its locations centre, from when, until the last seen in it. */
export const stayCandidateSchema = z.object({
  center: spotSchema,
  since: timestampSchema,
  startApprox: z.literal('by').optional(),
  lastAt: timestampSchema,
  /** How many locations the middle is of, so the next moves it by its share. */
  count: z.number().int().positive(),
  /** What the spot is called, where its person asked while it was under way (`Stop.name`). */
  name: stopSchema.shape.name,
  named: stopSchema.shape.named,
})
export type StayCandidate = z.infer<typeof stayCandidateSchema>

/**
 * Where this phone is staying now. `away` is set once a location shows it clearly beyond the
 * stay: since when, and the stay those locations make, which takes over once away has held for
 * `VISIT_CONFIRM_MS`. A location back inside forgets it, so one stray fix does not end a stay.
 */
export const staySchema = stayCandidateSchema.extend({
  away: z.object({ since: timestampSchema, next: stayCandidateSchema }).optional(),
})
export type Stay = z.infer<typeof staySchema>

/**
 * Flags a shared stop carries: 1, its start is the time they got there by (`by`); 2, its end is
 * the time they left after (`after`); 4, they are still there. A flag a later build adds is
 * ignored by this one.
 */
export const STOP_FLAG = { startBy: 1, endAfter: 2, open: 4 } as const

/**
 * A stop as a location message tells it: where, in ten-thousandths of a degree (about 11 m), when
 * it began in minutes since 1970, how many minutes it lasted, and its flags (`STOP_FLAG`). Kept
 * this short because every location carries the day's.
 */
export const sharedStopSchema = z.tuple([
  z.number().int().min(-900_000).max(900_000),
  z.number().int().min(-1_800_000).max(1_800_000),
  z.number().int().nonnegative().max(MAX_EPOCH_MINUTES),
  z.number().int().min(0).max(MAX_STOP_MINUTES),
  z.number().int().min(0).max(255),
])
export type SharedStop = z.infer<typeof sharedStopSchema>

/**
 * A name its person picked for one of the stops in the same message: which, by its place in
 * `stops`, 1 for a place and 0 for an address, and the name.
 */
export const sharedStopNameSchema = z.tuple([
  z
    .number()
    .int()
    .nonnegative()
    .max(MAX_SHARED_STOPS - 1),
  z.union([z.literal(0), z.literal(1)]),
  z.string().min(1).max(MAX_SHARED_STOP_NAME_LENGTH),
])
export type SharedStopName = z.infer<typeof sharedStopNameSchema>
