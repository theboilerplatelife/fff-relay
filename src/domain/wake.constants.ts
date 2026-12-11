import { LOCATION_REPORT_INTERVAL_MS } from './constants'

// Waking phones: how often the relay does, which it leaves asleep, and the push token a phone
// seals for FFF's forwarder. Apart from `constants.ts` only to keep each file within its limit.

/**
 * The soonest the relay wakes the same phone again, however often members report: at most sixty
 * wake-ups an hour. A report inside the interval wakes nobody and is not retried, so what it
 * brought is seen at the next wake-up, or when the phone next syncs on its own.
 */
export const WAKE_MIN_INTERVAL_MS = 60 * 1000
/**
 * How lately a member's phone must have reported from its background location task (a sync that
 * says `reporting`) for the relay to leave it asleep when someone else reports: two report
 * intervals, so one late fix does not have it woken. Such a phone syncs about once a minute and
 * reads what is new in that answer, so waking it would bring nothing. One that stops reporting,
 * as with location turned off or its sharing paused, is woken again from the first report after
 * this has passed. A location put any other way, as with the app open, does not count.
 */
export const WAKE_SKIP_AFTER_REPORT_MS = 2 * LOCATION_REPORT_INTERVAL_MS

/**
 * The longest push token sealed for the forwarder. The longest Expo push token there can be, with
 * the platform and the time it was sealed, is 218 bytes of JSON; X-Wing, a nonce and a tag add
 * 1,160 (`HYBRID_BYTES.sealedWakeTokenOverhead`), 1,378 bytes in all: 1,838 characters of
 * base64url, which `wake-seal.test.ts` holds to this.
 */
export const MAX_SEALED_WAKE_TOKEN_LENGTH = 2_048
/**
 * How long the forwarder takes a sealed push token after the phone sealed it. A phone with an
 * alert on seals it again each time it tells its relay where to wake it: when the app opens, when
 * an alert is switched, and from the background once the one it gave is `WAKE_TOKEN_RESEAL_MS`
 * old. So one older than this belongs to a phone that has neither been opened, nor woken, nor
 * reported its location for weeks.
 */
export const WAKE_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
/**
 * How old the sealed push token a phone gave its relay may get before the phone, woken or
 * reporting in the background, seals it again: a week, well inside `WAKE_TOKEN_MAX_AGE_MS`, so a
 * phone whose app is never opened keeps being woken.
 */
export const WAKE_TOKEN_RESEAL_MS = 7 * 24 * 60 * 60 * 1000
/**
 * How soon a phone tries again to seal its push token from the background, after a try that could
 * not give one (no token to be had just then, or the relay not answering): an hour, so a phone
 * that cannot get a token does not ask for one at every background run.
 */
export const WAKE_TOKEN_RESEAL_RETRY_MS = 60 * 60 * 1000
/** How far ahead of the forwarder's clock a sealed token may be dated, for a phone's clock. */
export const WAKE_TOKEN_MAX_AHEAD_MS = 60 * 60 * 1000
/**
 * The most wake-ups the forwarder sends in a day (UTC), for every relay together, unless it is set
 * another (`FFF_WAKE_FORWARD_DAILY_CAP`). Beyond it, it answers that a wake-up failed until
 * midnight UTC, and phones sync on their own as they do on a relay that wakes none.
 */
export const DEFAULT_FORWARDED_WAKES_PER_DAY = 20_000
/**
 * How long the forwarder keeps what it notes of one wake-up, a keyed hash of the push token and
 * when it woke that phone: a day after the wake-up, removed within the hour after that. It needs
 * only the last `WAKE_MIN_INTERVAL_MS` of them, but removes them an hour's worth at a time.
 */
export const FORWARD_TAG_RETENTION_MS = 24 * 60 * 60 * 1000

/**
 * A wake-up skips a group of the phone's that finished a sync this recently, in the same run of
 * the app: its relay has nothing newer to tell it.
 */
export const WAKE_SYNC_SKIP_MS = 15 * 1000
