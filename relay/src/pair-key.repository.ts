import { z } from 'zod'
import { keyIdSchema, pairKeyItemSchema, timestampSchema } from '@domain/index'
import type { GroupId, KeyId, MemberId } from '@domain/index'
import { memberKey, readStored } from './member-records'
import type { RelayStore } from './store'

/** One pair-key message as the relay keeps it: the key it carries, sealed, and when it came. */
const keptPairKeySchema = z.object({
  keyId: keyIdSchema,
  ciphertext: pairKeyItemSchema.shape.ciphertext,
  writtenAt: timestampSchema,
})
type KeptPairKey = z.infer<typeof keptPairKeySchema>

/**
 * What one member sent another of pair keys: the latest, and the one before it, which boxes
 * sealed just before a renewal still name.
 */
const pairKeyRecordSchema = z.object({
  latest: keptPairKeySchema,
  previous: keptPairKeySchema.optional(),
})
export type PairKeyRecord = z.infer<typeof pairKeyRecordSchema>

const keyOf = (groupId: GroupId, from: MemberId, to: MemberId) =>
  memberKey('pairkey', groupId, from, to)

export async function loadPairKeyRecord(
  store: RelayStore,
  groupId: GroupId,
  from: MemberId,
  to: MemberId,
): Promise<PairKeyRecord | null> {
  return readStored(pairKeyRecordSchema, await store.get(keyOf(groupId, from, to)))
}

/** The pair key a record holds under `keyId`, the latest or the one before; undefined if neither. */
export function keptUnder(record: PairKeyRecord | null, keyId: KeyId): KeptPairKey | undefined {
  return [record?.latest, record?.previous].find((kept) => kept?.keyId === keyId)
}

/**
 * Keeps a new pair-key message from `from` to `to`. The latest one kept becomes the one before
 * it, unless it carries the same key, as a message sent again after a lost answer does: then it
 * is only replaced.
 */
export async function savePairKey(
  store: RelayStore,
  groupId: GroupId,
  from: MemberId,
  to: MemberId,
  kept: KeptPairKey,
): Promise<void> {
  const record = await loadPairKeyRecord(store, groupId, from, to)
  const before = record?.latest.keyId === kept.keyId ? record.previous : record?.latest
  const next: PairKeyRecord = { latest: kept, ...(before ? { previous: before } : {}) }
  await store.set(keyOf(groupId, from, to), JSON.stringify(next))
}
