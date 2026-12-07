import type { RelayErrorCode } from '@domain/index'

export type RelayFailure = RelayErrorCode | 'network' | 'invalid_response'

/** Why a relay request failed, in a form use cases can branch on. */
export class RelayRequestError extends Error {
  constructor(
    readonly code: RelayFailure,
    message: string,
  ) {
    super(message)
  }
}
