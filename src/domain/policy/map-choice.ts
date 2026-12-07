import type { MapChoice } from '../schemas/group.schema'

/** The map a phone draws in the end: Apple's, Google's, or the open map. */
export type MapKind = 'apple' | 'google' | 'open'

/**
 * The map a phone draws when nobody has chosen: the one that needs nothing set up, which on an
 * iPhone is Apple's own, and elsewhere the open map. Groups from before the choice keep this.
 */
export function usualMap(os: string): MapChoice {
  return os === 'ios' ? 'platform' : 'open'
}

/**
 * Which map this phone draws: this person's own choice where they made one, else the group's,
 * else the usual one for the phone (`usualMap`). The phone maker's map is Apple's on an iPhone and
 * Google's on Android, where it needs a Google Maps key in the build (`googleAvailable`); without
 * one, Android draws the open map.
 */
export function mapToShow(
  group: MapChoice | undefined,
  own: MapChoice | undefined,
  os: string,
  googleAvailable: boolean,
): MapKind {
  const choice = own ?? group ?? usualMap(os)
  if (choice === 'open') return 'open'
  if (os === 'ios') return 'apple'
  return googleAvailable ? 'google' : 'open'
}
