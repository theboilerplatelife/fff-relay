import {
  MAX_CLOCK_SKEW_MS,
  REQUEST_HEADER,
  RELAY_API_PREFIX,
  RETIRED_API_PREFIXES,
  memberIdSchema,
  requestSigningPayload,
  signatureSchema,
  timestampSchema,
} from '@domain/index'
import type { KeyBundle, MemberId, RosterMember } from '@domain/index'
import { hashText, verifySigned } from '@infrastructure/crypto/verify'
import { fail } from './errors'

export interface RelayRequest {
  readonly method: string
  /** The URL path, with or without a hosting prefix before `/v2`. */
  readonly path: string
  /** Header names must be lower-case. */
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly body: string
}

/** The path as clients sign it: everything from `/v2` onward. */
export function apiPath(path: string): string {
  const start = path.indexOf(`${RELAY_API_PREFIX}/`)
  return start < 0 ? path : path.slice(start)
}

/**
 * Whether a request is in a protocol this relay no longer speaks (`RETIRED_API_PREFIXES`): what it
 * is answered tells an old build's person to update, whatever the request was.
 */
export function isRetired(path: string): boolean {
  return (
    !path.includes(`${RELAY_API_PREFIX}/`) &&
    RETIRED_API_PREFIXES.some((prefix) => path.includes(`${prefix}/`))
  )
}

/**
 * Who a request says it is from, and what it says that proves it. Nothing is proven yet: the
 * signature is checked with the keys of that member (`provenAmong`, `provenBy`), which the relay
 * finds in the group the request is about, or in the document a new group or a join brings.
 */
export interface Caller {
  readonly id: MemberId
  readonly payload: string
  readonly signature: string
}

/**
 * Reads who a request is from, and checks that it was made now. There are no accounts or
 * sessions: each request proves possession of a member's key, once the relay knows which keys
 * those are.
 */
export function authenticate(request: RelayRequest, now: Date): Caller {
  const id = memberIdSchema.safeParse(request.headers[REQUEST_HEADER.member])
  const time = timestampSchema.safeParse(request.headers[REQUEST_HEADER.time])
  const signature = signatureSchema.safeParse(request.headers[REQUEST_HEADER.signature])
  if (!id.success || !time.success || !signature.success) {
    return fail(401, 'unauthorized', 'Missing or malformed signature headers')
  }
  if (Math.abs(now.getTime() - Date.parse(time.data)) > MAX_CLOCK_SKEW_MS) {
    return fail(401, 'unauthorized', 'Request time is too far from the relay clock')
  }
  const payload = requestSigningPayload({
    method: request.method,
    path: apiPath(request.path),
    time: time.data,
    bodyHash: hashText(request.body),
  })
  return { id: id.data, payload, signature: signature.data }
}

/**
 * The caller, proven: the request is signed with the Ed25519 key of `keys`, which the relay has
 * checked are the keys `caller.id` stands for.
 */
export function provenBy(caller: Caller, keys: KeyBundle): MemberId {
  if (!verifySigned('request', { payload: caller.payload, signature: caller.signature }, keys.ed)) {
    return fail(401, 'unauthorized', 'Request signature does not verify')
  }
  return caller.id
}

/**
 * The caller, proven as one of `members`, with the keys the group holds for them. A caller not
 * proven so is told only that it is not a member, whether its id is listed or not, and after the
 * same work either way: a removed phone learns it was removed, and nobody can ask the relay
 * whether someone else is still in the group by sending a request under their id.
 */
export function provenAmong(caller: Caller, members: readonly RosterMember[]): MemberId {
  const member = members.find((m) => m.id === caller.id)
  // An id the group does not list is checked against the first member's keys all the same, and
  // refused whatever that gives, so that neither the answer nor its timing tells the two apart.
  const keys = (member ?? members[0])?.keys
  const signed = { payload: caller.payload, signature: caller.signature }
  const holds = keys !== undefined && verifySigned('request', signed, keys.ed)
  if (!member || !holds) {
    return fail(403, 'not_a_member', 'This device is not a member of the group')
  }
  return caller.id
}
