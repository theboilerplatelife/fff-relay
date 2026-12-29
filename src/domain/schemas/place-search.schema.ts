import { z } from 'zod'
import { coordinatesSchema } from './common.schema'
import { spotSchema } from './stop.schema'

/** Long enough for any real name or address; anything longer is refused before it leaves the phone. */
export const MAX_PLACE_QUERY_LENGTH = 200
/** Fewer letters than this say too little to suggest anything, so nothing is sent yet. */
export const MIN_SUGGEST_LENGTH = 3
/** The most suggestions shown under what is being typed. */
export const MAX_PLACE_SUGGESTIONS = 6

/**
 * The rough part of the world a search looks in first (`roughArea`): its middle, a point of a grid
 * about 22 km apart, and how many degrees the box around it is high and wide.
 */
export interface SearchArea {
  readonly latitude: number
  readonly longitude: number
  readonly latitudeDelta: number
  readonly longitudeDelta: number
}

/**
 * A place by its name, and where it is, as a map lists it. The name is written by whoever mapped
 * it, so a phone shows it on one plain line (`plainName`).
 */
export const namedPlaceSchema = z.object({
  name: z.string().min(1).max(MAX_PLACE_QUERY_LENGTH),
  at: spotSchema,
})
export type NamedPlace = z.infer<typeof namedPlaceSchema>

/** Whose search a phone's suggestions come from: Apple's on an iPhone, Google's on Android. */
export type PlaceSearchBy = 'Apple' | 'Google'

/**
 * A place the phone's own search suggests while a name or an address is typed: what it is, and
 * where, as the search words it. It comes from outside the app, so it is checked like anything
 * else that does. A search that says where it is with the suggestion (Android's) gives that too, as
 * `at`; one that does not (Apple's) is asked once a suggestion is picked.
 */
export const placeSuggestionSchema = z.object({
  title: z.string().min(1).max(MAX_PLACE_QUERY_LENGTH),
  subtitle: z.string().max(MAX_PLACE_QUERY_LENGTH),
  at: coordinatesSchema.optional(),
  /** How far it is from where the search looked, where that is what tells it from another. */
  meters: z.number().nonnegative().optional(),
})
export type PlaceSuggestion = z.infer<typeof placeSuggestionSchema>

/**
 * A search's answer: the suggestions in it that hold up, as many as are shown. One that does not
 * is left out, not the whole answer with it. Anything but a list is no answer.
 */
export const placeSuggestionsSchema = z.array(z.unknown()).transform((items) =>
  items
    .flatMap((item) => {
      const parsed = placeSuggestionSchema.safeParse(item)
      return parsed.success ? [parsed.data] : []
    })
    .slice(0, MAX_PLACE_SUGGESTIONS),
)
