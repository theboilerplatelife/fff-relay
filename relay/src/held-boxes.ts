import { boxMark } from '@domain/index'
import type { HeldBox, InboxItem, SyncResponse } from '@domain/index'

/**
 * What to hand a phone of the `boxes` kept for it, given those it says it holds: every box but the
 * ones named just as they are kept, by sender, kind and mark (`boxMark`), which are only named
 * back (`unchanged`). A phone that names a box kept no longer hears nothing of it,
 * and so drops it.
 */
export function withoutHeld(
  boxes: readonly InboxItem[],
  held: readonly HeldBox[] = [],
): Pick<SyncResponse, 'inbox' | 'unchanged'> {
  const isHeld = (box: InboxItem) => (h: HeldBox) =>
    h.from === box.from && h.kind === box.kind && h.mark === boxMark(box.ciphertext)
  const named = boxes.flatMap((box) => held.find(isHeld(box)) ?? [])
  if (named.length === 0) return { inbox: [...boxes] }
  return {
    inbox: boxes.filter((box) => !held.some(isHeld(box))),
    unchanged: named.map(({ from, kind }) => ({ from, kind })),
  }
}
