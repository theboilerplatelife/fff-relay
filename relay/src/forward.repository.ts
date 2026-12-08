import { z } from 'zod'
import { FORWARD_TAG_RETENTION_MS, WAKE_MIN_INTERVAL_MS, timestampSchema } from '@domain/index'
import { dayOf } from './idle'
import type { RelayStore } from './store'

// What the forwarder keeps, and nothing more: for each wake-up, a keyed hash of the push token
// (`wakeTokenTag`) and when it was sent, under the hour it was sent in, for a day; and how many
// wake-ups it sent each day. No token, and nothing of who asked.
//
//   forward/wake/<YYYY-MM-DDTHH>/<tag>   { wokenAt }
//   forward/count/<YYYY-MM-DD>           { count }
//   forward/tidied                       { hour }: the last hour it removed what was due

const WAKE_PREFIX = 'forward/wake/'
const COUNT_PREFIX = 'forward/count/'
const TIDIED_KEY = 'forward/tidied'
const MS_PER_HOUR = 60 * 60 * 1000
/** How many times a count is read and written again when other wake-ups change it meanwhile. */
const COUNT_ATTEMPTS = 8
/** How many notes tidying removes at once. */
const DELETE_BATCH = 50

const wokenSchema = z.object({ wokenAt: timestampSchema })
const countSchema = z.object({ count: z.number().int().nonnegative() })
const tidiedSchema = z.object({ hour: z.string() })

/** The hour, in UTC, as the forwarder files its notes under: `2026-12-07T10`. */
const hourOf = (time: number) => new Date(time).toISOString().slice(0, 13)

function read<T>(schema: z.ZodType<T>, raw: string | null): T | null {
  if (raw === null) return null
  try {
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/**
 * Notes a wake-up for the token `tag` stands for, unless it was woken in the last
 * `WAKE_MIN_INTERVAL_MS`: true if it may be woken now. Noted before it is sent, and only if nobody
 * else noted one meanwhile, so two relays asking for the same phone at once wake it once.
 */
export async function claimWake(store: RelayStore, tag: string, now: Date): Promise<boolean> {
  const time = now.getTime()
  const recently = (raw: string | null) => {
    const noted = read(wokenSchema, raw)
    return noted !== null && time - Date.parse(noted.wokenAt) < WAKE_MIN_INTERVAL_MS
  }
  const hour = hourOf(time)
  const before = hourOf(time - WAKE_MIN_INTERVAL_MS)
  if (before !== hour && recently(await store.get(`${WAKE_PREFIX}${before}/${tag}`))) return false
  const key = `${WAKE_PREFIX}${hour}/${tag}`
  const reading = await store.read(key)
  if (recently(reading.value)) return false
  return store.setIfUnchanged(key, JSON.stringify({ wokenAt: now.toISOString() }), reading.mark)
}

/**
 * Gives back the minute `claimWake` noted at `now` for the token `tag` stands for, when that
 * wake-up was not sent after all, so a relay that asks again within the minute is not told it
 * was. A note written since, by another wake-up, is left as it is.
 */
export async function releaseWake(store: RelayStore, tag: string, now: Date): Promise<void> {
  const key = `${WAKE_PREFIX}${hourOf(now.getTime())}/${tag}`
  if (read(wokenSchema, await store.get(key))?.wokenAt === now.toISOString()) {
    await store.delete(key)
  }
}

/**
 * Whether the day's wake-ups (UTC) are all sent: a read and nothing more, so that past the cap a
 * request is turned away before the forwarder opens anything or notes anything.
 */
export async function capReached(store: RelayStore, now: Date, cap: number): Promise<boolean> {
  const count = read(countSchema, await store.get(`${COUNT_PREFIX}${dayOf(now)}`))?.count ?? 0
  return count >= cap
}

/**
 * Counts a wake-up against the day's `cap`: true if it may be sent, false once the day's are all
 * sent, until midnight UTC. Counted before it is sent, so that wake-ups sent at once never pass
 * the cap; one that then fails is given back (`refundWake`), so an Expo outage, or a phone Expo
 * cannot reach, does not spend the day's wake-ups on every retry.
 */
export async function countWake(store: RelayStore, now: Date, cap: number): Promise<boolean> {
  const key = `${COUNT_PREFIX}${dayOf(now)}`
  for (let attempt = 0; attempt < COUNT_ATTEMPTS; attempt += 1) {
    const reading = await store.read(key)
    const count = read(countSchema, reading.value)?.count ?? 0
    if (count >= cap) return false
    const next = JSON.stringify({ count: count + 1 })
    if (await store.setIfUnchanged(key, next, reading.mark)) return true
  }
  return false
}

/**
 * Gives back the day's slot a wake-up that was not sent took (`countWake`), never going below
 * none. Best effort: a slot it cannot give back after `COUNT_ATTEMPTS` tries stays spent.
 */
export async function refundWake(store: RelayStore, now: Date): Promise<void> {
  const key = `${COUNT_PREFIX}${dayOf(now)}`
  for (let attempt = 0; attempt < COUNT_ATTEMPTS; attempt += 1) {
    const reading = await store.read(key)
    const count = read(countSchema, reading.value)?.count ?? 0
    if (count === 0) return
    const next = JSON.stringify({ count: count - 1 })
    if (await store.setIfUnchanged(key, next, reading.mark)) return
  }
}

/**
 * Removes what the forwarder noted of wake-ups sent more than `FORWARD_TAG_RETENTION_MS` ago, an
 * hour's notes at a time, and the counts of days before today. At most once an hour, whichever
 * copy of the relay asks: the hour is claimed before anything is removed. A removal cut short is
 * finished by the next hour's, which looks at everything.
 */
export async function tidyForwarder(store: RelayStore, now: Date): Promise<void> {
  const hour = hourOf(now.getTime())
  const reading = await store.read(TIDIED_KEY)
  if (read(tidiedSchema, reading.value)?.hour === hour) return
  if (!(await store.setIfUnchanged(TIDIED_KEY, JSON.stringify({ hour }), reading.mark))) return
  // Every note filed under an hour this old was written a whole retention period ago or more.
  const latestDue = hourOf(now.getTime() - FORWARD_TAG_RETENTION_MS - MS_PER_HOUR)
  const today = dayOf(now)
  const wakes = (await store.list(WAKE_PREFIX)).filter(
    (key) => key.slice(WAKE_PREFIX.length, WAKE_PREFIX.length + 13) <= latestDue,
  )
  const counts = (await store.list(COUNT_PREFIX)).filter(
    (key) => key.slice(COUNT_PREFIX.length) < today,
  )
  const due = [...wakes, ...counts]
  for (let start = 0; start < due.length; start += DELETE_BATCH) {
    await Promise.all(due.slice(start, start + DELETE_BATCH).map((key) => store.delete(key)))
  }
}
