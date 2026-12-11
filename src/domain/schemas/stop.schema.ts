import { z } from 'zod'
import { MAX_EPOCH_MINUTES, MAX_STOP_MINUTES, MAX_STOP_NAME_LENGTH } from '../where-been.constants'
import { timestampSchema } from './common.schema'

/** A point on the map, without how sure the phone was of it: where a stop or a stay is. */
export const spotSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
})
export type Spot = z.infer<typeof spotSchema>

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
   * What the phone's own geocoder called the spot, asked once, on a tap of "What's here?"
   * (`nameStopUseCase`), and kept on this phone only; `NO_STOP_NAME` where it found none.
   */
  name: z.string().min(1).max(MAX_STOP_NAME_LENGTH).optional(),
})
export type Stop = z.infer<typeof stopSchema>

/** What a stop is called where the geocoder found no name for it: kept, so it is not asked again. */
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
