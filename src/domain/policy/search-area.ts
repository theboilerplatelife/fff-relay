import type { Coordinates } from '../schemas/common.schema'
import type { SearchArea } from '../schemas/place-search.schema'

/**
 * How coarse the area told to the phone maker's search is, in degrees of latitude: about 22 km.
 * Near enough to put what is in the same part of the country first, and far too coarse to say
 * where the pin, or the person whose phone opened the map there, is.
 */
export const SEARCH_GRID_DEGREES = 0.2

/** Past this far from the equator a step of longitude grows no wider: there are no towns there. */
const MAX_GRID_LATITUDE = 80

const nearest = (value: number, step: number) => Math.round(value / step) * step
const within = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value))
/** Without the last digits a multiplication leaves, so that one area is always written one way. */
const tidy = (value: number) => Number(value.toFixed(4)) + 0

/**
 * The rough area around a point, for a search to look in first: a point of a grid about 22 km
 * apart each way, and a box reaching one step from it on every side, so that `at`, at most half a
 * step from the grid's point, is well inside. Every point of a square of the grid gives the same
 * area, so all it says is which square.
 */
export function roughArea(at: Pick<Coordinates, 'latitude' | 'longitude'>): SearchArea {
  const latitude = within(nearest(at.latitude, SEARCH_GRID_DEGREES), 90 - SEARCH_GRID_DEGREES)
  // A degree of longitude narrows toward the poles: the step widens to stay as many kilometers.
  const narrowing = Math.cos((within(latitude, MAX_GRID_LATITUDE) * Math.PI) / 180)
  const step = SEARCH_GRID_DEGREES / narrowing
  return {
    latitude: tidy(latitude),
    longitude: tidy(within(nearest(at.longitude, step), 180 - step)),
    latitudeDelta: tidy(2 * SEARCH_GRID_DEGREES),
    longitudeDelta: tidy(2 * step),
  }
}
