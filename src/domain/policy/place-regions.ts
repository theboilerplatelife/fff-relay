import type { WatchedPlace } from '../schemas/visit.schema'

/**
 * The places whose edges the phone watches for all its groups at once, at most `limit`, as many
 * as the phone lets one app watch (20 on an iPhone, 100 on Android). They are dealt in turn, one
 * of each group's in the order the phone came into the groups, then a second of each, and so on,
 * so that no group's places crowd out another's. A paused group asks for none. A place that two
 * groups both hold, the same id, middle and size, is watched once, for both. The phone tells a
 * crossing by the place's id, so another place under an id already dealt is left out: that group
 * notes its visits from its locations alone (`isWatchedAs` never takes the one for the other).
 */
export function shareRegions(
  groups: readonly (readonly WatchedPlace[])[],
  limit: number,
): WatchedPlace[] {
  const regions: WatchedPlace[] = []
  const rounds = Math.max(0, ...groups.map((places) => places.length))
  for (let round = 0; round < rounds; round++) {
    for (const places of groups) {
      const place = places[round]
      if (!place || regions.some((dealt) => dealt.id === place.id)) continue
      if (regions.length >= limit) return regions
      regions.push(place)
    }
  }
  return regions
}
