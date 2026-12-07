import type { LockEntry } from '../schemas/message.schema'

/**
 * Whether a phone that runs the group is missing its own settings, and with them any lock
 * decisions of its own: it has noted, where it keeps its membership, when it last sent settings
 * (`ownLocksAsOf`), and what it holds of its own settings (`own`, its entry in its copy) is
 * nothing, or older than that.
 *
 * Its copy of the settings was then lost, or cannot be read, and what the relay handed back is
 * not its newest. Settings sent from it would carry none of the decisions it made, or old ones,
 * and every phone would take them for its latest say: locks it set would stop holding, and locks
 * it lifted would hold again. So it sends none until its own are back.
 *
 * A phone that never noted any is missing nothing: it never sent settings.
 */
export function ownLocksMissing(notedAt: string | undefined, own: LockEntry | undefined): boolean {
  if (notedAt === undefined) return false
  return own === undefined || Date.parse(own.sentAt) < Date.parse(notedAt)
}

/**
 * What that note becomes after a sync, from the entry of its own the phone's copy now holds.
 *
 * - Someone who no longer runs the group has no say over locks left, and nothing to lose: the
 *   note is dropped, and they start afresh if they are named again.
 * - It is written from the first settings of their own the copy holds, and from then on follows
 *   the time of their newest settings, never back. Whether or not those carry a lock decision:
 *   kept only by phones that had decided one, the note would show a relay that keeps a phone's
 *   own settings from it, by which phones then hold back, who has set or lifted a lock. Who
 *   sends settings at all the relay knows anyway.
 */
export function ownLocksNoted(
  notedAt: string | undefined,
  own: LockEntry | undefined,
  runsGroup: boolean,
): string | undefined {
  if (!runsGroup) return undefined
  if (own === undefined) return notedAt
  if (notedAt === undefined) return own.sentAt
  return Date.parse(own.sentAt) > Date.parse(notedAt) ? own.sentAt : notedAt
}
