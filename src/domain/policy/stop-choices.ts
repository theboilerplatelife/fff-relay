import type { NamedPlace } from '../schemas/place-search.schema'
import type { Spot } from '../schemas/stop.schema'
import { MAX_STOP_CHOICES, MAX_STOP_NAME_LENGTH, NEAR_STOP_METERS } from '../where-been.constants'
import { cutName, plainName } from './plain-name'
import { firstOfEach } from './place-name-search'
import type { PlaceNear } from './place-name-search'
import { distanceMeters } from './place-presence'

/** A name found for a spot, as a stop may be called: on one plain line, and no longer than kept. */
export function asStopName(found: string | null): string | null {
  const name = plainName(found)
  return name && cutName(name, MAX_STOP_NAME_LENGTH)
}

/**
 * The places to offer as where someone stopped: those within `NEAR_STOP_METERS` of it, the nearest
 * first, each once, and at most `MAX_STOP_CHOICES`.
 */
export function placesByStop(places: readonly NamedPlace[], at: Spot): PlaceNear[] {
  const near = places
    .flatMap((place) => {
      const name = asStopName(place.name)
      const meters = distanceMeters(at, place.at)
      return name && meters <= NEAR_STOP_METERS ? [{ place: { name, at: place.at }, meters }] : []
    })
    .sort((a, b) => a.meters - b.meters)
  return firstOfEach(near, MAX_STOP_CHOICES)
}
