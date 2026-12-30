const MS_PER_SECOND = 1000

/** The later of two times, either of which may be missing. */
export function laterOf(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Date.parse(a) >= Date.parse(b) ? a : b
}

/** A time to the second, as a location message carries it. */
export const secondsOf = (at: string) => Math.floor(Date.parse(at) / MS_PER_SECOND)
