import type { NamedPlace } from '../schemas/place-search.schema'
import type { Spot } from '../schemas/stop.schema'
import { distanceMeters } from './place-presence'

/** Two places of one name closer than this are one place, drawn twice on the map. */
const SAME_PLACE_METERS = 60

/**
 * Accents apart from their letters, and apostrophes: "Joe's" and "joes", "Café" and "cafe". And the
 * joiners some scripts write inside a word, which people often type without.
 */
const DROPPED = /[\u0300-\u036f'’‘`\u200C\u200D]/g
/**
 * Whatever is neither a letter, a digit nor a mark parts words. Marks are part of a word in many
 * scripts, as the vowels of Hindi and Thai are: parted at them, a word is single letters, which
 * begin words of nearly every name.
 */
const BETWEEN = /[^\p{L}\p{M}\p{N}]+/u
/** What makes a word of it: not a mark by itself, as one left over from an emoji. */
const WORD = /[\p{L}\p{N}]/u

/** A name or what was typed as its words, lowered, without accents, apostrophes or signs. */
function wordsOf(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(DROPPED, '')
    .toLowerCase()
    .split(BETWEEN)
    .filter((word) => WORD.test(word))
}

/**
 * How well a name answers what was typed, less being better: 0 the name itself, 1 a name that
 * begins with it, 2 one with every word typed beginning one of its own. Null for no match.
 */
function matchRank(name: readonly string[], typed: readonly string[]): number | null {
  if (!typed.every((word) => name.some((own) => own.startsWith(word)))) return null
  const [whole, start] = [name.join(' '), typed.join(' ')]
  if (whole === start) return 0
  return whole.startsWith(start) ? 1 : 2
}

/** A place, and how far it is from where was asked about. */
export interface PlaceNear {
  readonly place: NamedPlace
  readonly meters: number
}

/** The first `most` of them, without a second place of the same name right beside one taken. */
export function firstOfEach(places: readonly PlaceNear[], most: number): PlaceNear[] {
  const taken: PlaceNear[] = []
  for (const next of places) {
    if (taken.length === most) break
    const again = taken.some(
      ({ place }) =>
        place.name === next.place.name &&
        distanceMeters(place.at, next.place.at) <= SAME_PLACE_METERS,
    )
    if (!again) taken.push(next)
  }
  return taken
}

/**
 * The places whose names answer what was typed, the best match first and, of those that match as
 * well, the nearest to `near`: at most `most`, each once. Nothing typed but signs finds none.
 */
export function placesNamed(
  typed: string,
  places: readonly NamedPlace[],
  near: Spot,
  most: number,
): PlaceNear[] {
  const words = wordsOf(typed)
  if (words.length === 0) return []
  const found = places
    .flatMap((place) => {
      const rank = matchRank(wordsOf(place.name), words)
      return rank === null ? [] : [{ place, rank, meters: distanceMeters(near, place.at) }]
    })
    .sort((a, b) => a.rank - b.rank || a.meters - b.meters)
  return firstOfEach(
    found.map(({ place, meters }) => ({ place, meters })),
    most,
  )
}
