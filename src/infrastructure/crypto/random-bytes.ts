/** A source of `length` cryptographically random bytes, injected into the crypto adapter. */
export type RandomBytes = (length: number) => Uint8Array
