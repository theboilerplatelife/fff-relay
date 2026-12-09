import { PROTOCOL_VERSION, RELAY_API_PREFIX, groupIdSchema } from '@domain/index'
import type { ErrorResponse } from '@domain/index'
import { apiPath, authenticate, isRetired } from './auth'
import type { RelayRequest } from './auth'
import { RelayError, fail } from './errors'
import { forwardWake, tidyForwarderIfDue } from './forward.handler'
import { createGroup, deleteGroup, replaceRoster } from './groups.handler'
import { joinGroup } from './join.handler'
import { exchangePairKeys } from './pair-key.handler'
import { exchangePhotos } from './photo.handler'
import { setPushToken } from './push.handler'
import type { Forwarder } from './push/forwarder'
import type { PushSender } from './push/sender'
import type { RelayStore } from './store'
import { sync } from './sync.handler'
import { exchangeTrails } from './trail.handler'

/**
 * The longest request body the relay reads. The largest is a sync from an admin of a full group
 * that carries its settings, one box of up to `MAX_SETTINGS_CIPHERTEXT_LENGTH` for each of
 * `MAX_GROUP_MEMBERS` members, about 1.3 MB, beside a location and a profile for each other
 * member, about 0.35 MB more: `box-size.test.ts` holds it to this. A full group's pair keys, one
 * request of `MAX_GROUP_MEMBERS` at most, come to about 0.16 MB.
 */
export const MAX_BODY_LENGTH = 2 * 1024 * 1024

export interface RelayContext {
  readonly store: RelayStore
  /** The most groups this relay will host. New groups are refused beyond it. */
  readonly maxGroups: number
  /**
   * After how many days without any member's phone connecting a group is removed
   * (`removeIdleGroups`). Absent or 0, none ever is.
   */
  readonly idleDays?: number
  readonly now: () => Date
  /** Sends wake-ups to members who asked for them. Absent or null, the relay wakes nobody. */
  readonly push?: PushSender | null
  /**
   * Forwards wake-ups for relays without push access of their own (`POST /v2/forward`). Absent
   * or null, as on every relay but FFF's, the route does not exist.
   */
  readonly forwarder?: Forwarder | null
  /**
   * Runs `work` after the response has gone out, where the host allows it. Without it the
   * relay finishes the work before answering.
   */
  readonly defer?: (work: Promise<unknown>) => void
}

export interface RelayResponse {
  readonly status: number
  readonly body: string
}

export type Relay = (request: RelayRequest) => Promise<RelayResponse>

function parseBody(body: string): unknown {
  if (body.length > MAX_BODY_LENGTH) return fail(400, 'bad_request', 'Request body is too large')
  if (body === '') return undefined
  try {
    return JSON.parse(body)
  } catch {
    return fail(400, 'bad_request', 'Request body is not JSON')
  }
}

async function route(context: RelayContext, request: RelayRequest): Promise<unknown> {
  // A phone on a build from before protocol v2 is told to update, whatever it asked.
  if (isRetired(request.path)) {
    return fail(410, 'update_required', 'This relay speaks a newer protocol: update FFF')
  }
  const method = request.method.toUpperCase()
  const [resource, id, action, ...rest] = apiPath(request.path)
    .slice(RELAY_API_PREFIX.length + 1)
    .split('/')

  if (method === 'GET' && resource === 'health' && id === undefined) {
    // A forwarder names the keys it opens tokens with, public ids only, so that whoever ships the
    // app can check its built-in key against the one the deployed forwarder holds.
    const keyIds = context.forwarder ? [...context.forwarder.keys.keys()] : null
    return { ok: true, protocol: PROTOCOL_VERSION, ...(keyIds ? { forwarderKeys: keyIds } : {}) }
  }
  // Read with a limit of its own, far below a sync's, and signed by nobody.
  if (method === 'POST' && resource === 'forward' && id === undefined) {
    return forwardWake(context, request.body)
  }
  if (resource !== 'groups' || rest.length > 0) return fail(404, 'not_found', 'No such route')

  const body = parseBody(request.body)
  // Who the request says it is from. It is proven by each handler, with the keys of that member.
  const caller = authenticate(request, context.now())
  if (id === undefined) {
    if (method === 'POST') return createGroup(context, caller, body)
    return fail(404, 'not_found', 'No such route')
  }
  const groupId = groupIdSchema.safeParse(id)
  if (!groupId.success) return fail(404, 'not_found', 'No such group')

  if (method === 'PUT' && action === 'roster') {
    return replaceRoster(context, caller, groupId.data, body)
  }
  if (method === 'POST' && action === 'join') return joinGroup(context, caller, groupId.data, body)
  if (method === 'POST' && action === 'sync') return sync(context, caller, groupId.data, body)
  if (method === 'POST' && action === 'photos') {
    return exchangePhotos(context, caller, groupId.data, body)
  }
  if (method === 'POST' && action === 'pair-keys') {
    return exchangePairKeys(context, caller, groupId.data, body)
  }
  if (method === 'POST' && action === 'trails') {
    return exchangeTrails(context, caller, groupId.data, body)
  }
  if (method === 'PUT' && action === 'push') {
    return setPushToken(context, caller, groupId.data, body)
  }
  if (method === 'DELETE' && action === undefined) return deleteGroup(context, caller, groupId.data)
  return fail(404, 'not_found', 'No such route')
}

/**
 * Builds the relay as a plain function from request to response, independent
 * of any hosting platform. It never logs request contents or caller addresses.
 */
export function createRelay(context: RelayContext): Relay {
  return async (request) => {
    try {
      await tidyForwarderIfDue(context)
      return { status: 200, body: JSON.stringify(await route(context, request)) }
    } catch (error: unknown) {
      if (error instanceof RelayError) {
        const body: ErrorResponse = { code: error.code, error: error.message }
        return { status: error.status, body: JSON.stringify(body) }
      }
      throw error
    }
  }
}
