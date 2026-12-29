/**
 * The `v` of the documents protocol v2 signs: a member list with no list of admins, an admission,
 * a message, and the mark on a membership saved by a build that speaks it. Protocol v1 numbered
 * its documents 1 and 2; v2 starts at 3, so that nothing v1 signed or stored can ever be read as
 * v2's. The relay's paths say `/v2`, and every signing label `fff/v2/`.
 */
export const PROTOCOL_VERSION = 3 as const
/**
 * The member list of a group that has admins beside its owner, which names who signed it, and the
 * owner's list of admins. Messages, admissions and requests stay at `PROTOCOL_VERSION`; a group's
 * list moves to this the first time its owner names an admin. Never used by protocol v1.
 */
export const ROSTER_WITH_ADMINS = 4 as const
/**
 * How many member lists can be signed under one list of admins: their versions run from just
 * past the one that list of admins was signed on top of (its `basedOn`) to this many further.
 * A member list's version only rises, and nothing takes a lower one, so an admin who signed one
 * at the highest version there is would leave nobody able to sign the next. Held to a span the
 * owner signed, the furthest an admin can go is a version the owner can still sign past, with a
 * new list of admins. Far more than any group changes its members.
 */
export const MAX_ROSTERS_PER_CHARTER = 1_000_000

/**
 * How often a phone with its app closed sends its location: the same, moving or not, so neither
 * the relay nor the wake-ups it sends can tell from the rhythm whether someone is on the move.
 * Crossing the edge of one of the group's places never makes a report due (CONSTITUTION 1.4).
 */
export const LOCATION_REPORT_INTERVAL_MS = 60 * 1000
export const FOREGROUND_SYNC_INTERVAL_MS = 30 * 1000
/**
 * How long the map's status box says "Checked just now" once the sync begun as the app came on
 * screen has worked, so that a pin reading "1h ago" is read as when that person's phone last
 * reported, not as old news on this one.
 */
export const JUST_CHECKED_MS = 4 * 1000
export const LOCATION_RETENTION_HOURS = 24
export const BACKGROUND_TASK_NAME = 'fff-location-report' as const
/** The task the phone runs when it crosses the edge of one of the group's places it watches. */
export const PLACE_CROSSING_TASK_NAME = 'fff-place-crossing' as const

export const GEOFENCE_DEFAULT_RADIUS_METERS = 200
export const GEOFENCE_MIN_RADIUS_METERS = 50
export const GEOFENCE_MAX_RADIUS_METERS = 50_000
export const MAX_GEOFENCES = 20
export const MAX_GEOFENCE_LABEL_LENGTH = 60
/**
 * How many places one person can have alerts on, counting ones since deleted.
 * A watched place is forgotten only when the person turns it off or this many
 * newer ones push it out, never because a list from the relay left it out.
 */
export const MAX_WATCHED_PLACES = 80
/** How far past a place's edge someone must be before they count as having left it. */
export const PLACE_EXIT_MARGIN_METERS = 30
/** How long a phone keeps a history of arrivals and departures at the group's places. */
export const VISIT_RETENTION_DAYS = 7
/**
 * How long a change must hold, inside a place or out of it, before it counts as an arrival or a
 * departure: driving past a place, or one stray fix, is not a visit. An arrival the phone's own
 * watch over the place's edge saw waits as long; a departure it saw counts at once.
 */
export const VISIT_CONFIRM_MS = 3 * 60 * 1000
/**
 * How long a phone watching a place waits, after it first sees someone outside whose arrival it
 * saw and nothing since, for their phone's word on whether they stayed. A departure their phone
 * saw by its locations is told only once it has held for `VISIT_CONFIRM_MS`, so the word can come
 * minutes after the location that showed them gone; twice that is room for it.
 */
export const ARRIVAL_WORD_WAIT_MS = 2 * VISIT_CONFIRM_MS
/**
 * How long a phone can go without a location before a change seen next is no longer dated as if it
 * had just happened. A phone that shares takes one about once a minute; the phone's own power
 * saving holds some back for a few minutes at a time, and a change counts only once it has held
 * for `VISIT_CONFIRM_MS`. Ten minutes is well past that, so an ordinary day's visits keep their
 * times, and a visit dated across a longer silence says it is not exact: a departure happened
 * after the last time the phone was seen inside, an arrival by the first time it was seen there.
 */
export const VISIT_GAP_MS = 10 * 60 * 1000
/**
 * How long after it begins to watch the edges of the group's places the phone may still be
 * settling: telling where it stands in each, perhaps in one moment and out the next while its
 * first locations sharpen. A change it tells within this must hold, as one a location shows does
 * (`VISIT_CONFIRM_MS`), before it is a visit.
 */
export const WATCH_SETTLE_MS = 2 * 60 * 1000
/** The most visits a phone keeps for one person: more than a busy week at every place. */
export const MAX_KEPT_VISITS = 500
/** How far back the visits go that a member's location message tells the people who may see them. */
export const VISIT_SHARE_HOURS = 24
/** The most visits one location message carries: the newest, when the day held more. */
export const MAX_SHARED_VISITS = 16
/** The most visits a phone keeps of one other member's, newest kept. */
export const MAX_SEEN_VISITS = 150
/**
 * How far back a location message says when its sender last arrived at or left a place, so that
 * an alert another phone raises late can still show when it happened.
 */
export const RECENT_MOVE_MS = 60 * 60 * 1000
/**
 * How long a call ("I'm OK", "I need help") rides with its sender's location after the tap, so a
 * phone that syncs late still reads it: the same hour as `RECENT_MOVE_MS`.
 */
export const CALL_CARRY_MS = 60 * 60 * 1000
/**
 * How long every location message is when it is sealed, in bytes, whatever it says: one with a
 * day of visits and stops and one with none look the same to the relay. The longest there can be
 * comes to 1,572 bytes, and `padding.test.ts` holds it to this.
 */
export const LOCATION_BOX_BYTES = 1_664
/**
 * How much of a location box its `body` may take: the box less what every message says around it
 * (who, to whom, in which group and when), which `padding.test.ts` holds this to. The names of
 * stops go in what room is left, so that no name makes a box longer than the rest
 * (`fittingStopNames`).
 */
export const LOCATION_BODY_BYTES = LOCATION_BOX_BYTES - 217

/** At or below this, and not charging, a battery is low: shown in red, and a low-battery alert. */
export const LOW_BATTERY_PERCENT = 15
/** A report at or above this ends a low battery, so the next low one is told again. */
export const LOW_BATTERY_CLEAR_PERCENT = 20
/** After how many hours with nothing from someone's phone a gone-quiet alert may be set to show. */
export const QUIET_HOURS = [1, 4, 12] as const
export const DEFAULT_QUIET_HOURS = 4

export const INVITE_TTL_HOURS = 48
export const MAX_PENDING_INVITES = 10
export const MAX_GROUP_MEMBERS = 20
/** How many groups one phone, with its one seed and member id, may be in at once. */
export const MAX_GROUPS_PER_PHONE = 3
/**
 * How many members and open invites the admin can set to always share their visits: every member,
 * and every invite there can be.
 */
export const MAX_VISIT_LOCKS = MAX_GROUP_MEMBERS + MAX_PENDING_INVITES
export const MAX_MEMBER_DISPLAY_NAME_LENGTH = 60
export const MAX_GROUP_NAME_LENGTH = 60

/** A member's photo is a square this many pixels wide, small enough to send to everyone. */
export const PHOTO_SIZE_PX = 96
/**
 * The most a photo's JPEG may take. Sealed for each of the other members of a full group, it
 * still fits in one request to the relay.
 */
export const MAX_PHOTO_BYTES = 4_800
/**
 * How long a phone waits before asking again for a photo the relay did not have, or before
 * sending its own again after that failed, so neither happens on every sync.
 */
export const PHOTO_RETRY_MS = 5 * 60 * 1000

/**
 * The longest sealed box of any kind but the settings: a location, a profile or a photo. The
 * longest is a profile, which carries the admission its member joined with: the invite's two
 * signing keys and the member's three public keys, signed with both signatures, about 11,800
 * characters. Sealed with a pair key, which adds 40 bytes to every box (a 24-byte nonce and a
 * 16-byte tag) and no signature, the longest profile, with eight features, comes to 17,032
 * characters, and `box-size.test.ts` holds it to this. A photo comes to 8,915, a location to 2,272
 * (`LOCATION_BOX_BYTES`). The limit stays where boxes sealed with X-Wing, 1,160 bytes more each,
 * set it.
 */
export const MAX_CIPHERTEXT_LENGTH = 20_480
/**
 * The longest sealed settings box. The settings of a full group, with every list as long as it
 * may be and every name as long as it may be written, come to 43,411 characters sealed with a pair
 * key, and `settings-size.test.ts` holds them to this. Only the settings may be this long, so that
 * nothing else a member stores on the relay grows with it.
 */
export const MAX_SETTINGS_CIPHERTEXT_LENGTH = 65_536
/** The longest signed text but a member list's: an admission, a list of admins, a pair key. */
export const MAX_SIGNED_PAYLOAD_LENGTH = 16_384
/**
 * The longest member list. Every member carries their phone's three public keys, about 4,300
 * characters, and whom they may see, up to 920 more: a full group of `MAX_GROUP_MEMBERS` with
 * `MAX_PENDING_INVITES` open invites, every list as long as it may be, comes to about 116,000
 * characters, which `roster.schema.test.ts` holds to this.
 */
export const MAX_ROSTER_PAYLOAD_LENGTH = 131_072
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000

/**
 * How long a phone seals what it sends one member with the same pair key before it makes them a
 * new one: about a day.
 */
export const PAIR_KEY_RENEW_MS = 24 * 60 * 60 * 1000
/**
 * The most pair keys one sync makes. Each costs a phone about 130 ms (signed with ML-DSA-65 and
 * Ed25519, sealed with X-Wing), so a full group's first sync, or its daily renewal, is spread over
 * a few syncs rather than holding one up for seconds.
 */
export const MAX_PAIR_KEYS_PER_SYNC = 4
/**
 * How many pair keys a phone keeps from each other member: the newest, and the one before it, for
 * boxes sealed just before a renewal.
 */
export const MAX_HELD_PAIR_KEYS = 2
/**
 * The longest sealed pair-key message. Its signed text is 269 characters, which escaped into the
 * signed document beside its Ed25519 signature (86 characters) and its ML-DSA-65 signature (4,412)
 * comes to 4,839 bytes. Sealed with X-Wing, which adds 1,160 bytes, that is 5,999 bytes: 7,999
 * characters of base64url, the same for every one, and `box-size.test.ts` holds it to this.
 */
export const MAX_PAIR_KEY_CIPHERTEXT_LENGTH = 8_192
