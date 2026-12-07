import { z } from 'zod'
import type { GroupId } from '@domain/index'
import {
  UNREADABLE,
  deleteGroupData,
  listGroupIds,
  readGroupRecord,
  saveGroup,
} from './group.repository'
import type { LoadedGroup } from './group.repository'
import type { RelayContext } from './relay'

const MS_PER_DAY = 24 * 60 * 60 * 1000
/** The period a relay goes by unless it is set another (`FFF_IDLE_DAYS`). */
export const DEFAULT_IDLE_DAYS = 90
/** Where the relay keeps when it last looked for idle groups, and since when it has. */
const SWEPT_KEY = 'idle/swept'

const sweptSchema = z.object({
  /** The first day this relay looked for idle groups: no group counts as idle from before it. */
  since: z.iso.date(),
  /** The last day it looked. */
  last: z.iso.date(),
})
type Swept = z.infer<typeof sweptSchema>

/** The day, in UTC, as the relay records it: a date and no time. */
export const dayOf = (now: Date) => now.toISOString().slice(0, 10)

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / MS_PER_DAY

async function readSwept(context: RelayContext): Promise<Swept | null> {
  const raw = await context.store.get(SWEPT_KEY)
  if (raw === null) return null
  try {
    const parsed = sweptSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/**
 * Removes every group no member's phone has connected to for longer than `idleDays`, with all
 * the relay holds for it, as the owner's deleting it does. At most once a day, whoever asks.
 *
 * A group is last used on the day its record says (`noteGroupUsed`). One whose record says
 * none, as every record stored before this rule does, counts from the first day this relay
 * looked: it is given the whole period from then, however long ago it was made.
 *
 * A group is read again just before it is removed, and left if it was used meanwhile. A phone
 * whose request is under way at that very moment, after more than the whole period away, can
 * still lose its group to this.
 *
 * A record that does not read as a group's, as every one a relay on protocol v1 stored, is
 * removed whenever the relay looks, with everything held for that group: no phone can use it, and
 * none is ever served it (`findGroup`).
 *
 * The day is noted as looked at only once every group has been looked at. A look that could not
 * list the groups is so made again by the next request that asks; one group that could not be
 * read or removed is passed over, and tried again with the next day's look.
 *
 * With no period set, nothing is ever removed.
 */
export async function removeIdleGroups(context: RelayContext): Promise<void> {
  const idleDays = context.idleDays ?? 0
  if (idleDays <= 0) return
  const today = dayOf(context.now())
  const swept = await readSwept(context)
  if (swept?.last === today) return
  const since = swept?.since ?? today

  const isIdle = (record: Awaited<ReturnType<typeof readGroupRecord>>) =>
    record === UNREADABLE ||
    (record !== null && daysBetween(record.lastUsedOn ?? since, today) > idleDays)
  const removeIfIdle = async (groupId: GroupId) => {
    if (!isIdle(await readGroupRecord(context.store, groupId))) return
    const again = await readGroupRecord(context.store, groupId)
    if (isIdle(again)) await deleteGroupData(context.store, groupId)
  }
  for (const groupId of await listGroupIds(context.store)) {
    await removeIfIdle(groupId).catch(() => undefined)
  }
  await context.store.set(SWEPT_KEY, JSON.stringify({ since, last: today } satisfies Swept))
}

/**
 * Notes on a group's record the day a member of it connected: a date, never a time, and written
 * at most once a day for each group, by the first of its members to connect that day. It is what
 * `removeIdleGroups` goes by. The same request then has the relay look for idle groups, if it
 * has not today.
 *
 * Written against the record as this request read it. Where another request changed the group
 * in between, or the store failed, nothing is written, the relay is not set looking, and the
 * next member to connect notes the day.
 */
export async function noteGroupUsed(
  context: RelayContext,
  groupId: GroupId,
  { record, mark }: LoadedGroup,
): Promise<void> {
  const today = dayOf(context.now())
  if (record.lastUsedOn === today) return
  // A day that could not be noted must not fail the request: the next one notes it.
  const noted = await saveGroup(
    context.store,
    groupId,
    { ...record, lastUsedOn: today },
    mark,
  ).catch(() => false)
  // Nor does this request then set the relay looking: its own group's record still says the
  // old day, and a group idle until this moment would be removed under the phone that has just
  // come back to it. Whichever request does note a day looks.
  if (!noted) return
  // The answer does not wait for the looking, where the host lets work go on after it.
  const tidying = removeIdleGroups(context).catch(() => undefined)
  if (context.defer) context.defer(tidying)
  else await tidying
}
