import type { RelayErrorCode } from '@domain/index'

/** An error the relay reports to the caller with a specific HTTP status. */
export class RelayError extends Error {
  constructor(
    readonly status: number,
    readonly code: RelayErrorCode,
    message: string,
  ) {
    super(message)
  }
}

export function fail(status: number, code: RelayErrorCode, message: string): never {
  throw new RelayError(status, code, message)
}
