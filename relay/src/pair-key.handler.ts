import { pairKeyRequestSchema } from '@domain/index'
import type { GroupId, PairKeyItem, PairKeyResponse } from '@domain/index'
import { provenAmong } from './auth'
import type { Caller } from './auth'
import { fail } from './errors'
import { requireGroup } from './group.repository'
import { keptUnder, loadPairKeyRecord, savePairKey } from './pair-key.repository'
import type { RelayContext } from './relay'

/**
 * Keeps the pair-key messages the caller made, each for the one member it is sealed for, and
 * hands over those it asks for, each from the member who sent it to the caller. They are kept
 * apart from the boxes every sync returns: a phone asks for one only when a box names a key it
 * does not hold. A caller writes only what it sends, and reads only what was sent to it.
 */
export async function exchangePairKeys(
  context: RelayContext,
  caller: Caller,
  groupId: GroupId,
  body: unknown,
): Promise<PairKeyResponse> {
  const { verified } = await requireGroup(context.store, groupId)
  const callerId = provenAmong(caller, verified.members)
  const others = verified.members.map((m) => m.id).filter((id) => id !== callerId)
  const request = pairKeyRequestSchema.safeParse(body)
  if (!request.success) return fail(400, 'bad_request', 'Malformed pair-key request')
  const { put, want } = request.data

  const writtenAt = context.now().toISOString()
  // One for each recipient, the last given: two at once would only replace each other.
  const latest = new Map(put.filter((box) => others.includes(box.to)).map((b) => [b.to, b]))
  // Each is kept under its own recipient, so all at once: someone new waits for them.
  await Promise.all(
    [...latest.values()].map(({ to, keyId, ciphertext }) =>
      savePairKey(context.store, groupId, callerId, to, { keyId, ciphertext, writtenAt }),
    ),
  )

  const asked = want.filter(
    (w, i) =>
      others.includes(w.from) &&
      want.findIndex((v) => v.from === w.from && v.keyId === w.keyId) === i,
  )
  const found = await Promise.all(
    asked.map(async ({ from, keyId }): Promise<PairKeyItem[]> => {
      const kept = keptUnder(await loadPairKeyRecord(context.store, groupId, from, callerId), keyId)
      return kept ? [{ from, ...kept }] : []
    }),
  )
  return { pairKeys: found.flat() }
}
