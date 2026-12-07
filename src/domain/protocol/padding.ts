const FILLER = '.'

const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit < 0xdc00
const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit < 0xe000

/** How many bytes a text takes once it is encoded as UTF-8, which is how it is sealed. */
export function utf8Length(text: string): number {
  let bytes = 0
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index)
    if (unit < 0x80) bytes += 1
    else if (unit < 0x800) bytes += 2
    else if (isHighSurrogate(unit) && isLowSurrogate(text.charCodeAt(index + 1))) {
      // A pair of surrogates is one character of four bytes.
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}

/**
 * The text to seal for a message, filled out to exactly `bytes`, so that every box of its kind is
 * the same size and its length says nothing about what is in it. The filler rides beside the
 * message's own fields (`pad`), and a reader drops it. A message already longer than `bytes` goes
 * out as it is.
 */
export function paddedMessage(message: Readonly<Record<string, unknown>>, bytes: number): string {
  const missing = bytes - utf8Length(JSON.stringify({ ...message, pad: '' }))
  if (missing < 0) return JSON.stringify(message)
  return JSON.stringify({ ...message, pad: FILLER.repeat(missing) })
}
