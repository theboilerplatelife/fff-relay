import type { z } from 'zod'
import {
  REQUEST_HEADER,
  RELAY_API_PREFIX,
  acknowledgedResponseSchema,
  errorResponseSchema,
  groupStateResponseSchema,
  healthResponseSchema,
  pairKeyResponseSchema,
  photoResponseSchema,
  requestSigningPayload,
  syncResponseSchema,
  trailResponseSchema,
} from '@domain/index'
import type { CryptoProvider } from '../crypto/crypto.provider'
import { RelayRequestError } from './relay.error'
import type { RelayProvider } from './relay.provider'

export interface HttpRelayOptions {
  readonly relayUrl: string
  readonly seed: string
  readonly crypto: CryptoProvider
  readonly fetch: typeof fetch
  readonly now: () => Date
}

/**
 * RelayProvider over HTTPS. Each request names the device by its member id and is signed with its
 * Ed25519 key, which the relay finds among the group's members under that id.
 */
export function createHttpRelay(options: HttpRelayOptions): RelayProvider {
  const { crypto, seed } = options
  const baseUrl = options.relayUrl.replace(/\/+$/, '')
  const memberId = crypto.memberIdOf(crypto.keyBundle(seed))

  function signatureHeaders(method: string, path: string, body: string): Record<string, string> {
    const time = options.now().toISOString()
    const payload = requestSigningPayload({ method, path, time, bodyHash: crypto.hash(body) })
    return {
      [REQUEST_HEADER.member]: memberId,
      [REQUEST_HEADER.time]: time,
      [REQUEST_HEADER.signature]: crypto.sign('request', payload, seed).signature,
    }
  }

  async function call<T>(
    method: string,
    route: string,
    schema: z.ZodType<T>,
    payload?: unknown,
  ): Promise<T> {
    const path = `${RELAY_API_PREFIX}${route}`
    const body = payload === undefined ? '' : JSON.stringify(payload)
    let response: Response
    let json: unknown
    try {
      response = await options.fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...signatureHeaders(method, path, body) },
        body: body === '' ? null : body,
      })
      json = await response.json()
    } catch {
      throw new RelayRequestError('network', 'Could not reach the relay')
    }
    if (!response.ok) {
      const failure = errorResponseSchema.safeParse(json)
      if (failure.success) throw new RelayRequestError(failure.data.code, failure.data.error)
      throw new RelayRequestError('invalid_response', `The relay answered ${response.status}`)
    }
    const parsed = schema.safeParse(json)
    if (!parsed.success) {
      throw new RelayRequestError('invalid_response', 'The relay sent an unexpected response')
    }
    return parsed.data
  }

  return {
    checkHealth: async () => {
      await call('GET', '/health', healthResponseSchema)
    },
    createGroup: (roster) => call('POST', '/groups', groupStateResponseSchema, { roster }),
    replaceRoster: (groupId, roster, charter) =>
      call('PUT', `/groups/${groupId}/roster`, groupStateResponseSchema, {
        roster,
        ...(charter ? { charter } : {}),
      }),
    join: (groupId, admission) =>
      call('POST', `/groups/${groupId}/join`, groupStateResponseSchema, { admission }),
    sync: (groupId, request) =>
      call('POST', `/groups/${groupId}/sync`, syncResponseSchema, request),
    deleteGroup: async (groupId) => {
      await call('DELETE', `/groups/${groupId}`, acknowledgedResponseSchema)
    },
    setPushToken: async (groupId, token) => {
      await call('PUT', `/groups/${groupId}/push`, acknowledgedResponseSchema, { token })
    },
    photos: (groupId, request) =>
      call('POST', `/groups/${groupId}/photos`, photoResponseSchema, request),
    pairKeys: (groupId, request) =>
      call('POST', `/groups/${groupId}/pair-keys`, pairKeyResponseSchema, request),
    trails: (groupId, request) =>
      call('POST', `/groups/${groupId}/trails`, trailResponseSchema, request),
  }
}
