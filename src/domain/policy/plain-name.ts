import { withoutLatinLookalikes, withoutLookalikes } from './lookalikes'

/**
 * Characters that change how text around them is laid out but show nothing themselves: control
 * characters (line breaks among them), the controls that reverse or isolate the direction of text,
 * line and paragraph separators, the soft hyphen, invisible operators, the byte-order mark, the
 * blank Braille cell (U+2800, which shows as an empty space but is no space to Unicode) and the
 * tags that hide text inside an emoji. The joiners that build emoji and some scripts' letters
 * (U+200C, U+200D) are kept. Written as escapes, so the source shows what it matches.
 */
const HIDDEN = new RegExp(
  [
    '[\\u0000-\\u001F\\u007F-\\u009F',
    '\\u00AD\\u061C\\u180E\\u200B\\u200E\\u200F',
    '\\u2028-\\u202E\\u2060-\\u2069\\u2800\\uFEFF\\uFFF9-\\uFFFB]',
    '|\\uDB40[\\uDC01\\uDC20-\\uDC7F]',
  ].join(''),
  'g',
)

/** Any run of spaces, of whatever kind (no-break, wide, thin), counts as one ordinary space. */
const SPACES = /\s+/g

/**
 * A name as a phone shows it: on one line, with nothing hidden in it, and no run of spaces wider
 * than one. Someone choosing their own name could otherwise push what is shown after it, such as
 * "not yet approved", off the edge of a notification, or turn it round. Null when nothing is left.
 */
export function plainName(name: string | null | undefined): string | null {
  if (name === null || name === undefined) return null
  // Line breaks become spaces before the rest is taken out, so words either side stay apart.
  const plain = name.replace(SPACES, ' ').replace(HIDDEN, '').replace(SPACES, ' ').trim()
  return plain === '' ? null : plain
}

/** A name cut to `most` characters, never through the middle of one that takes two, as an emoji. */
export function cutName(name: string, most: number): string {
  let kept = ''
  for (const character of name) {
    if (kept.length + character.length > most) break
    kept += character
  }
  return kept.trimEnd()
}

/**
 * Every code point Unicode says a reader should not see (Default_Ignorable_Code_Point), the
 * joiners `plainName` keeps for display among them, and the blank Braille cell: a name that
 * differs from another only by one of these reads the same. Written out, as the escapes show
 * what each range is.
 */
const IGNORABLE = new RegExp(
  [
    '[\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F',
    '\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\u3164\\uFE00-\\uFE0F',
    '\\u2800\\uFEFF\\uFFA0\\uFFF0-\\uFFF8\\u{1BCA0}-\\u{1BCA3}\\u{1D173}-\\u{1D17A}',
    '\\u{E0000}-\\u{E0FFF}]',
  ].join(''),
  'gu',
)

/**
 * A name on one plain line, in the one form Unicode has for each of its letters (whatever width it
 * was written in), with every character nobody sees taken out and each letter from another
 * alphabet that looks like a Latin one turned into that letter. Characters nobody sees come out
 * before the letters are put in that form, and again after, since one between a letter and its
 * accent keeps the two apart; and accents are joined again to the Latin letters that lookalikes
 * become, so "Jos\u00E9" spelled either way is one name.
 */
function unmasked(name: string): string {
  const plain = (plainName(name) ?? '')
    .replace(IGNORABLE, '')
    .normalize('NFKC')
    .replace(IGNORABLE, '')
  return withoutLookalikes(plain).normalize('NFC')
}

/** A name folded for comparing whatever its case: lowered, then its lookalikes taken out again. */
function folded(name: string): string {
  // Lower case by Unicode's own rules, never the phone's language: every phone must agree.
  return withoutLookalikes(unmasked(name).toLowerCase()).normalize('NFC')
}

/** A name as it reads on screen, in its own case: "AIice", with a capital i, reads as "Alice". */
function shape(name: string): string {
  return withoutLatinLookalikes(unmasked(name))
}

/**
 * Whether two names would read as the same: once both are on one plain line, ignoring case, the
 * different widths or forms Unicode has for one letter, the letters of other alphabets that
 * Unicode lists as looking Latin (`withoutLookalikes`), and Latin letters that pass for one
 * another in their own case (`withoutLatinLookalikes`). Rarer lookalikes are not caught; that is
 * why every chosen name waits for the admin, and why a name that mixes alphabets is never approved
 * in one tap.
 */
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const left = folded(a)
  return left !== '' && (left === folded(b) || shape(a) === shape(b))
}
