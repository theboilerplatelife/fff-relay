/** A value as it was read, with a mark of that reading to write against. */
export interface Reading {
  /** Null when nothing is stored under the key. */
  readonly value: string | null
  /** What `setIfUnchanged` takes to mean "as I read it": null when nothing was stored. */
  readonly mark: string | null
}

/**
 * The only persistence the relay needs: a flat key-value store of small text
 * values. Everything the relay stores is either public-key metadata or
 * ciphertext it cannot read.
 */
export interface RelayStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
  /** Every key that starts with `prefix`. */
  list(prefix: string): Promise<readonly string[]>
  /** Reads a value together with a mark of what was read, for `setIfUnchanged`. */
  read(key: string): Promise<Reading>
  /**
   * Writes `value` only if the key still holds what `mark` was read with; with a null mark, only
   * if it still holds nothing. Returns whether it wrote: false means another write came first,
   * and nothing was changed. A record that is read, checked and then replaced is written this
   * way, so two requests cannot both replace what each of them read.
   */
  setIfUnchanged(key: string, value: string, mark: string | null): Promise<boolean>
}
