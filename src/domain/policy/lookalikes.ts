import { LOOKALIKE_LETTERS } from './lookalike-letters'

/** Each lookalike, as a character, and the Latin letter it passes for. */
const LOOKALIKES: ReadonlyMap<string, string> = new Map(
  Object.entries(LOOKALIKE_LETTERS).flatMap(([latin, codes]) =>
    codes.map((code) => [String.fromCodePoint(code), latin] as const),
  ),
)

/** A name with each lookalike letter replaced by the Latin letter it looks like. */
export function withoutLookalikes(name: string): string {
  return [...name].map((letter) => LOOKALIKES.get(letter) ?? letter).join('')
}

/**
 * Latin letters and digits, alone or in pairs, that read as another in the fonts phones show names
 * in (SF on iPhone, Roboto on Android): a capital I, a small l, the digit 1 and a bar are each one
 * upright stroke, the digit 0 passes for a capital O, and "rn", "cl" and "vv" set close read as
 * "m", "d" and "w". Case matters: a small "l" looks like a capital "I" but not a small "i".
 */
const LATIN_LOOKALIKES: readonly (readonly [RegExp, string])[] = [
  [/[I1|]/g, 'l'],
  [/0/g, 'O'],
  [/rn/g, 'm'],
  [/cl/g, 'd'],
  [/vv/g, 'w'],
  [/VV/g, 'W'],
]

/** A name with each of those replaced by the one it reads as, in the case it is written in. */
export function withoutLatinLookalikes(name: string): string {
  return LATIN_LOOKALIKES.reduce(
    (shape, [lookalike, letter]) => shape.replace(lookalike, letter),
    name,
  )
}

const LATIN = /\p{Script=Latin}/u

/**
 * A character of any alphabet but Latin: a letter, or a digit or mark of its own, such as the Thai
 * zero that passes for an "o". What every alphabet shares (spaces, ASCII digits, punctuation,
 * emoji, the okina in Hawaiian names) does not count, nor do marks that take the alphabet of the
 * letter they sit on.
 */
const NOT_LATIN = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u

/** The alphabets with most letters that pass for Latin ones, and so for one another. */
const LOOKALIKE_ALPHABETS = [
  /\p{Script=Cyrillic}/u,
  /\p{Script=Greek}/u,
  /\p{Script=Armenian}/u,
  /\p{Script=Cherokee}/u,
  /\p{Script=Lisu}/u,
  /\p{Script=Coptic}/u,
]

/**
 * Whether a name mixes alphabets in a way that is how a name is made to look like another, as
 * "Mom" with a Cyrillic "o" in it does: a Latin letter beside any character of another alphabet,
 * or letters of two of the alphabets that pass for Latin. Nobody's own name needs either.
 */
export function mixesAlphabets(name: string): boolean {
  if (LATIN.test(name)) return NOT_LATIN.test(name)
  return LOOKALIKE_ALPHABETS.filter((alphabet) => alphabet.test(name)).length > 1
}
