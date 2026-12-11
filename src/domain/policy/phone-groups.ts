import { MAX_GROUPS_PER_PHONE } from '../constants'
import type { GroupId } from '../schemas/crypto.schema'
import type { PhoneGroups } from '../schemas/phone-groups.schema'

/**
 * The list with `id` in it, last, and on screen; null where the phone is in as many groups as it
 * may be. A group already listed keeps its place and is put on screen.
 */
export function withGroup(groups: PhoneGroups, id: GroupId): PhoneGroups | null {
  if (groups.ids.includes(id)) return { ids: groups.ids, chosen: id }
  if (groups.ids.length >= MAX_GROUPS_PER_PHONE) return null
  return { ids: [...groups.ids, id], chosen: id }
}

/**
 * The list without `id`. Where it was on screen, the group after it comes on screen, or else the
 * one before it; with none left, none.
 */
export function withoutGroup(groups: PhoneGroups, id: GroupId): PhoneGroups {
  const at = groups.ids.indexOf(id)
  if (at < 0) return groups
  const ids = groups.ids.filter((other) => other !== id)
  if (groups.chosen !== id) return { ids, chosen: groups.chosen }
  return { ids, chosen: ids[at] ?? ids[at - 1] ?? null }
}

/** The list with `id` on screen; unchanged where it is not one of the phone's groups. */
export function choosingGroup(groups: PhoneGroups, id: GroupId): PhoneGroups {
  return groups.ids.includes(id) ? { ids: groups.ids, chosen: id } : groups
}
