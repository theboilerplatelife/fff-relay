import { MAX_VISIT_LOCKS } from '../constants'
import type { LockKey } from '../schemas/crypto.schema'
import type { LockDecision, LockKind } from '../schemas/message.schema'
import type { LockChoice } from './lock-decisions'
import type { Lockable } from './visit-locks'

/** A sender's own lock decisions, one list for each kind. */
export type OwnDecisions = { readonly [K in LockKind]: readonly LockDecision[] }

/** A key as a sender's own decisions name it: an invite's moves to the member it let in. */
export function settledKey(key: LockKey, members: readonly Lockable[]): LockKey {
  return members.find((member) => member.joinedWith === key)?.id ?? key
}

/**
 * A sender's own decisions of one kind with each on an invite moved to the member it let in,
 * keeping its time (the later, where the sender holds one on each). None is dropped: see
 * `boundedDecisions`.
 */
export function settledDecisions(
  decisions: readonly LockDecision[],
  members: readonly Lockable[],
): LockDecision[] {
  const byKey = new Map<LockKey, LockDecision>()
  for (const decision of decisions) {
    const key = settledKey(decision.key, members)
    const held = byKey.get(key)
    if (!held || Date.parse(decision.at) > Date.parse(held.at)) byKey.set(key, { ...decision, key })
  }
  return [...byKey.values()]
}

/**
 * A sender's own decisions of one kind as its settings carry them and its copy keeps them: never
 * more than `MAX_VISIT_LOCKS`, whatever went into the list. It is the one place each list is cut,
 * after every decision made or taken over has been added.
 *
 * Those on a key in `placed` (a member's id, or an open invite's key) all stay: one per member
 * and open invite is at most that many. One on any other key is kept too, where there is room:
 * it may be on an invite the member list has forgotten, whose member this phone cannot match to
 * it until it has read what their phone says, and dropped, the lock would be gone for good on
 * every phone. Only room lets one of those go, the oldest first.
 */
export function boundedDecisions(
  decisions: readonly LockDecision[],
  placed: readonly LockKey[],
): LockDecision[] {
  const known = decisions.filter((decision) => placed.includes(decision.key))
  const kept = known.slice(Math.max(0, known.length - MAX_VISIT_LOCKS))
  const others = decisions
    .filter((decision) => !placed.includes(decision.key))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, MAX_VISIT_LOCKS - kept.length)
  return [...others, ...kept]
}

/**
 * A sender's own decisions of `kind`, with those of `made` of that kind decided at `at`, each in
 * place of any on its key. One taken over from someone else keeps the time it brings, never later
 * than `at`.
 */
export function withDecisions(
  decisions: readonly LockDecision[],
  made: readonly LockChoice[],
  at: string,
  kind: LockKind,
): LockDecision[] {
  const ofKind = made.filter((choice) => choice.kind === kind)
  const keys = ofKind.map((choice) => choice.key)
  const kept = decisions.filter((decision) => !keys.includes(decision.key))
  const timeOf = (brought: string | undefined) =>
    brought !== undefined && Date.parse(brought) < Date.parse(at) ? brought : at
  return [
    ...kept,
    ...ofKind.map(({ key, locked, at: brought }) => ({ key, locked, at: timeOf(brought) })),
  ]
}
