import { z } from 'zod'
import { MAX_GEOFENCES, MAX_GROUP_MEMBERS, MAX_KEPT_VISITS, MAX_SEEN_VISITS } from '../constants'
import { MAX_KEPT_STOPS, MAX_SEEN_STOPS } from '../where-been.constants'
import { coordinatesSchema, timestampSchema } from './common.schema'
import { groupIdSchema, memberIdSchema, randomIdSchema } from './crypto.schema'
import { geofenceSchema } from './geofence.schema'
import { staySchema, stopSchema } from './stop.schema'
import { ownTrailSchema } from './trail.schema'

/**
 * How a visit's time is meant where the phone did not see the change happen, as after a while with
 * no location (`VISIT_GAP_MS`): a departure dated by the last time the phone was seen inside
 * happened `after` it, and an arrival dated by the first time it was seen there happened `by` it.
 */
export const visitApproxSchema = z.enum(['after', 'by'])
export type VisitApprox = z.infer<typeof visitApproxSchema>

/**
 * Someone arriving at or leaving one of the group's places. Only the place and the time: never
 * where they were, and nothing about the journeys between places.
 */
export const placeVisitSchema = z.object({
  placeId: randomIdSchema,
  /** The place as it was called, and the icon it had, when the visit happened. */
  label: geofenceSchema.shape.label,
  icon: geofenceSchema.shape.icon,
  kind: z.enum(['arrived', 'left']),
  /**
   * When the change was first seen, or when the phone crossed the place's edge. A change seen in a
   * location, and an arrival seen as a crossing, count once they have held for `VISIT_CONFIRM_MS`.
   */
  at: timestampSchema,
  /** Set where `at` is not when it happened, but a time it happened after or by. Came later. */
  approx: visitApproxSchema.optional(),
})
export type PlaceVisit = z.infer<typeof placeVisitSchema>

/** A time for a visit, and how it is meant where it is not when the visit happened. */
export const visitDatingSchema = z.object({
  at: timestampSchema,
  approx: visitApproxSchema.optional(),
})
export type VisitDating = z.infer<typeof visitDatingSchema>

/**
 * What this phone knows about being at one of the group's places, from its own location. The
 * place's middle and size are kept so that one the admin moves or resizes starts again.
 */
export const visitTrackSchema = z.object({
  id: randomIdSchema,
  label: geofenceSchema.shape.label,
  icon: geofenceSchema.shape.icon,
  center: coordinatesSchema,
  radiusMeters: z.number(),
  /** Inside or not, once that has held; absent until the first answer has. */
  inside: z.boolean().optional(),
  /**
   * A change seen but not yet held long enough to count, from a location or an arrival the phone
   * saw as it crossed the edge: which way, and since when. Seen first after a while with no
   * location, it carries the time its visit is to have (`VISIT_GAP_MS`).
   */
  pending: z
    .object({ inside: z.boolean(), since: timestampSchema, dated: visitDatingSchema.optional() })
    .optional(),
  /**
   * When this phone last knew where it stood in this place: the last location precise enough to
   * judge it by, or the phone crossing its edge. Came later: a track kept without it goes by
   * `lastFixAt`.
   */
  seenAt: timestampSchema.optional(),
  /**
   * Since when the phone itself has watched this place's edge, as the place now is
   * (`watchPlacesUseCase`): a crossing it reports after then is one it saw happen. Absent while
   * it does not.
   */
  watchedFrom: timestampSchema.optional(),
})
export type VisitTrack = z.infer<typeof visitTrackSchema>

/** One of the group's places as the phone is asked to watch its edge: which, where, and how big. */
export const watchedPlaceSchema = z.object({
  id: randomIdSchema,
  center: coordinatesSchema.pick({ latitude: true, longitude: true }),
  radiusMeters: z.number().positive(),
})
export type WatchedPlace = z.infer<typeof watchedPlaceSchema>

/**
 * The phone telling FFF it crossed the edge of a place it watches, in or out. An iPhone tells at
 * once and says nothing of when, so the crossing is dated when it is told. Android says when it
 * saw it, since the app may run only later, and since when it has watched the place's edge: it
 * tells where things stand each time it begins.
 */
export const placeCrossingSchema = z.object({
  place: watchedPlaceSchema,
  inside: z.boolean(),
  /** When the phone saw it cross, by the location that showed it. */
  crossedAt: timestampSchema.optional(),
  /** When the phone last began to watch the place's edge, before it told this. */
  watchedSince: timestampSchema.optional(),
})
export type PlaceCrossing = z.infer<typeof placeCrossingSchema>

/** Everything this phone keeps about its own visits: its place in each, and the history. */
export const visitStateSchema = z.object({
  /** The group this history is of. Another group's is never shown, nor added to. */
  groupId: groupIdSchema,
  /** When the last location used was recorded. One recorded earlier is not news. */
  lastFixAt: timestampSchema.optional(),
  /**
   * Since when this phone has known that the admin set its visits to always be shared. Absent
   * while the person may choose for themselves.
   */
  lockedFrom: timestampSchema.optional(),
  /**
   * When the lock decision last heeded was made: that carried by the settings that last said
   * whether these visits are always shared (`LockHeard`). Settings carrying none later say
   * nothing new: a relay serving old ones again changes nothing.
   */
  lockHeardAt: timestampSchema.optional(),
  /**
   * Who sent those settings: the owner, or an admin the owner let set locks. Came later; a state
   * saved without it reads, and its `lockHeardAt` then holds whoever sends next.
   */
  lockHeardFrom: memberIdSchema.optional(),
  /**
   * The same three for the pause lock, kept by the same rules (`withLockHeard`): since when this
   * phone has known its person cannot pause, when the decision last heeded was made, and who sent
   * it. Came later; a state saved without them reads as never told of one.
   */
  pauseLockedFrom: timestampSchema.optional(),
  pauseHeardAt: timestampSchema.optional(),
  pauseHeardFrom: memberIdSchema.optional(),
  places: z.array(visitTrackSchema).max(MAX_GEOFENCES),
  /** Oldest first, none older than `VISIT_RETENTION_DAYS`. */
  visits: z.array(placeVisitSchema).max(MAX_KEPT_VISITS),
  /**
   * Since when this phone has noted stops and its route: the first location a build that notes
   * them used. Nothing from before it is shared. Those below came later; a state saved without
   * them reads as none noted yet.
   */
  stopsFrom: timestampSchema.optional(),
  /** Where this phone is staying now, if anywhere (`noteStops`). */
  stay: staySchema.optional(),
  /**
   * When the last location sure enough to count toward a stop was recorded: a silence before a
   * stay is measured from it. Absent until there is one.
   */
  stopFixAt: timestampSchema.optional(),
  /** Its stops, oldest first, none ended longer ago than `VISIT_RETENTION_DAYS`. */
  stops: z.array(stopSchema).max(MAX_KEPT_STOPS).optional(),
  /** Its route of the last day, and what it has sent of it (`noteTrail`). */
  trail: ownTrailSchema.optional(),
})
export type VisitState = z.infer<typeof visitStateSchema>

export const emptyVisitState = (groupId: string): VisitState => ({
  groupId,
  places: [],
  visits: [],
})

/**
 * A visit as a member's location message tells it: the place's id, 1 for arrived or 0 for left,
 * and when, in seconds since 1970. Kept this short because every location message carries the
 * day's; the phone that reads it knows the place's name.
 */
export const sharedVisitSchema = z.tuple([
  randomIdSchema,
  z.union([z.literal(0), z.literal(1)]),
  z.number().int().nonnegative(),
])
export type SharedVisit = z.infer<typeof sharedVisitSchema>

/** What this phone holds of one other member's visits, as that member's phone told it. */
export const seenMemberSchema = z.object({
  memberId: memberIdSchema,
  /** When the newest location message read from them was sent. An older one is not read again. */
  heardAt: timestampSchema,
  /** Oldest first, none older than `VISIT_RETENTION_DAYS`. */
  visits: z.array(placeVisitSchema).max(MAX_SEEN_VISITS),
  /** Their stops, by when each began, none ended longer ago than visits are kept. Came later. */
  stops: z.array(stopSchema).max(MAX_SEEN_STOPS).optional(),
})
export type SeenMember = z.infer<typeof seenMemberSchema>

/** The visits of the other members this phone may see, kept on it like its own. */
export const seenVisitsSchema = z.object({
  groupId: groupIdSchema,
  members: z.array(seenMemberSchema).max(MAX_GROUP_MEMBERS),
})
export type SeenVisits = z.infer<typeof seenVisitsSchema>

export const emptySeenVisits = (groupId: string): SeenVisits => ({ groupId, members: [] })
