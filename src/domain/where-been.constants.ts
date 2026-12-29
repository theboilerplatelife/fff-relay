/**
 * Where someone has been beyond the group's places: the stops their phone notes, and the route it
 * went over the last day. Both go where visits go and stop where visits stop (CONSTITUTION 1.3).
 */
const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE

/** How far from the middle of a stay its locations may wander and still be the same stay. */
export const STOP_RADIUS_METERS = 150
/** How long a stay must last to be a stop: a red light or a slow queue is not one. */
export const STOP_MIN_MS = 10 * MS_PER_MINUTE
/**
 * How soon after a stop ends a stay that begins within `STOP_RADIUS_METERS` of it carries it on:
 * stepping out to the car and back is one stop, not two.
 */
export const STOP_MERGE_MS = 10 * MS_PER_MINUTE
/**
 * The widest uncertainty a location may have and still count toward a stop. A phone's ordinary
 * fixes are within about 100 m; one wider than a stay could put someone in it who is not.
 */
export const STOP_FIX_ACCURACY_METERS = 150
/**
 * The latest time a stop or a route point may say, in minutes since 1970: the year 2160, later
 * than any a phone could mean and far inside what a date can hold. Anything beyond is not a time,
 * and is refused where it is read: turned into a date it would throw.
 */
export const MAX_EPOCH_MINUTES = 100_000_000
/** The longest a shared stop says it lasted, in minutes: as long as visits are kept. */
export const MAX_STOP_MINUTES = 7 * 24 * 60
/** The longest name a stop is kept under, as the phone's search gave it. */
export const MAX_STOP_NAME_LENGTH = 120
/** The longest name a location message tells for a stop: a longer one is told cut to this. */
export const MAX_SHARED_STOP_NAME_LENGTH = 60
/**
 * How far from the middle of a stop a place may be and still be offered as its name: a little
 * past how far a stay may wander (`STOP_RADIUS_METERS`), since a map puts a big shop's name in
 * its middle, and people stay by its door.
 */
export const NEAR_STOP_METERS = 200
/** The most places offered as a stop's name, the nearest first: a busy street has dozens. */
export const MAX_STOP_CHOICES = 20
/** The most stops a phone keeps of its own: more than a busy week. */
export const MAX_KEPT_STOPS = 200
/** The most stops one location message carries: the newest of the last day. */
export const MAX_SHARED_STOPS = 8
/** The most stops a phone keeps of one other member's, newest kept: from a week of messages. */
export const MAX_SEEN_STOPS = 120

/** The widest uncertainty a location may have and still be a point on the route. */
export const TRAIL_FIX_ACCURACY_METERS = 100
/** How far a point on the route must be from the last one kept: about a city block. */
export const TRAIL_MIN_METERS = 150
/** How long after the last point kept the next may be: a route, not a recording. */
export const TRAIL_MIN_MS = 2 * MS_PER_MINUTE
/** How far back a route goes, on the phone that notes it and on those that read it. */
export const TRAIL_HOURS = 24
/** The most points a route keeps: past it, the point that changes its shape least is dropped. */
export const TRAIL_MAX_POINTS = 300
/** The longest a route may be once written out (`encodeTrail`): past it, likewise. */
export const TRAIL_MAX_LINE_CHARS = 2_400
/**
 * How long every route message is when it is sealed, in bytes, whatever it says: a busy day, a
 * quiet one, and none at all look the same to the relay. The longest there can be comes to 2,640
 * bytes, and `padding.test.ts` holds it to this. Sealed, it is 4,150 characters, well inside
 * `MAX_TRAIL_CIPHERTEXT_LENGTH`.
 */
export const TRAIL_BOX_BYTES = 3_072
/**
 * How often a phone that shares its location sends its route, whether or not it moved, and
 * whether or not it shares where it has been: someone who keeps that to themselves sends an empty
 * one, the same size, as often. Sooner when whom it is sealed for changes.
 */
export const TRAIL_SEND_MS = 15 * MS_PER_MINUTE
/** How often a phone asks for the routes it may read, at most, while one is on its screen. */
export const TRAIL_FETCH_MS = 5 * MS_PER_MINUTE
/** A route's points older than this are dropped: the last day. */
export const TRAIL_MAX_AGE_MS = TRAIL_HOURS * MS_PER_HOUR

/**
 * The longest sealed route box the relay keeps (`trailRequestSchema`): a member's route of the
 * last day, sealed for one member who may see their location. A phone fills every route box out to
 * one size before it seals it (`TRAIL_BOX_BYTES`), well below this, which leaves that size room to
 * grow without the relay having to change.
 */
export const MAX_TRAIL_CIPHERTEXT_LENGTH = 8_192
