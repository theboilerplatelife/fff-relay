import type { z } from 'zod'
import { parseJson } from '@domain/index'
import type { GroupId, MemberId } from '@domain/index'
import type { RelayStore } from './store'

/**
 * Where the relay keeps each kind of thing it holds for a group's members, at
 * `<kind>/<group>/<member>`; a pair key's sender, then its recipient, in place of the one member.
 * Clearing up after a member who left, or a whole group, goes over all of them (`purgeMembers`).
 */
const MEMBER_KINDS = ['outbox', 'push', 'photo', 'trail', 'pairkey'] as const
type MemberKind = (typeof MEMBER_KINDS)[number]

export const memberKey = (kind: MemberKind, groupId: GroupId, ...ids: MemberId[]) =>
  [kind, groupId, ...ids].join('/')

/** A stored text as `schema` reads it: null where there is none, or it does not read. */
export function readStored<T>(schema: z.ZodType<T>, raw: string | null): T | null {
  const parsed = schema.safeParse(raw === null ? undefined : parseJson(raw))
  return parsed.success ? parsed.data : null
}

/** One record of its kind for each member of a group, kept as `schema` reads it. */
export function memberRecords<T>(kind: MemberKind, schema: z.ZodType<T>) {
  return {
    load: async (store: RelayStore, groupId: GroupId, memberId: MemberId): Promise<T | null> =>
      readStored(schema, await store.get(memberKey(kind, groupId, memberId))),
    save: (store: RelayStore, groupId: GroupId, memberId: MemberId, record: T): Promise<void> =>
      store.set(memberKey(kind, groupId, memberId), JSON.stringify(record)),
    remove: (store: RelayStore, groupId: GroupId, memberId: MemberId): Promise<void> =>
      store.delete(memberKey(kind, groupId, memberId)),
  }
}

/**
 * Deletes everything held for anyone in the group for whom `keep` is false, whatever its kind:
 * once a member is removed, nothing they put stays, nor any pair key they sent or were sent.
 * Every kind at once: someone is waiting, for an invite link or to see a change made.
 */
export async function purgeMembers(
  store: RelayStore,
  groupId: GroupId,
  keep: (memberId: string) => boolean,
): Promise<void> {
  const purge = async (kind: MemberKind) => {
    const prefix = `${kind}/${groupId}/`
    const keys = await store.list(prefix)
    const gone = keys.filter((key) => !key.slice(prefix.length).split('/').every(keep))
    await Promise.all(gone.map((key) => store.delete(key)))
  }
  await Promise.all(MEMBER_KINDS.map(purge))
}
