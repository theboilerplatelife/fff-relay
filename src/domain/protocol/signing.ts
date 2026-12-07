/**
 * Every signature covers a context label followed by the document, so a
 * signature made for one purpose can never be accepted for another. Protocol v2's labels say so,
 * so that nothing signed under v1's can be taken for v2's.
 */
export const SIGNING_CONTEXT = {
  roster: 'fff/v2/roster',
  charter: 'fff/v2/charter',
  admission: 'fff/v2/admission',
  pairKey: 'fff/v2/pair-key',
  request: 'fff/v2/request',
} as const
export type SigningContext = keyof typeof SIGNING_CONTEXT

/**
 * The headers that sign a relay request: who sends it (their member id), when, and the Ed25519
 * signature, checked with the `ed` key of the keys that id stands for.
 */
export const REQUEST_HEADER = {
  member: 'x-fff-member',
  time: 'x-fff-time',
  signature: 'x-fff-signature',
} as const

export const RELAY_API_PREFIX = '/v2'

/**
 * Paths of protocols this relay no longer speaks. A request to one is answered with
 * `update_required`, so that a phone on an old build can tell its person to update FFF.
 */
export const RETIRED_API_PREFIXES = ['/v1'] as const

export function signingInput(context: SigningContext, payload: string): string {
  return `${SIGNING_CONTEXT[context]}\n${payload}`
}

export interface RequestDescriptor {
  readonly method: string
  readonly path: string
  readonly time: string
  readonly bodyHash: string
}

/** The text a device signs to authenticate one relay request. */
export function requestSigningPayload(request: RequestDescriptor): string {
  return [request.method.toUpperCase(), request.path, request.time, request.bodyHash].join('\n')
}
