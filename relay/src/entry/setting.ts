/**
 * A whole number of zero or more as the environment gives it, or `fallback` where it is not one.
 * A variable that is unset, or set to nothing (a blank line in an env file, or a variable passed
 * through that was never set), counts as not given: read as a number it would be 0, which for the
 * most groups means none, and for the idle period means never.
 */
export function setting(value: string | undefined, fallback: number): number {
  const configured = Number(value)
  const given = value !== undefined && value.trim() !== ''
  return given && Number.isInteger(configured) && configured >= 0 ? configured : fallback
}

/** Text as the environment gives it, or `fallback` where it is unset or set to nothing. */
export function textSetting(value: string | undefined, fallback: string): string {
  return value !== undefined && value.trim() !== '' ? value : fallback
}
