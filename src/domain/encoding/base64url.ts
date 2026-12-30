const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const INVALID = 0xff
/** Text is put together this many bytes at a time: a call takes only so many arguments. */
const CHUNK_BYTES = 3 * 1024

/** The 6-bit value each character code up to that of `z` stands for, or `INVALID`. */
const VALUES = new Uint8Array(128).fill(INVALID)
Array.from(ALPHABET, (char, value) => (VALUES[char.charCodeAt(0)] = value))

// A sync writes and reads hundreds of thousands of these characters, in an engine that compiles
// nothing on a phone: three bytes or four characters a step, through tables, and no text searched
// or grown a character at a time.
export function encodeBase64Url(bytes: Uint8Array): string {
  let out = ''
  const byteAt = (at: number) => bytes[at] ?? 0
  for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
    const end = Math.min(start + CHUNK_BYTES, bytes.length)
    const codes = new Uint8Array(Math.ceil(((end - start) * 4) / 3))
    let index = 0
    for (let at = start; at < end; at += 3) {
      const three = (byteAt(at) << 16) | (byteAt(at + 1) << 8) | byteAt(at + 2)
      // Writes past the end, for a last step of one or two bytes, are dropped.
      codes[index++] = ALPHABET.charCodeAt(three >> 18)
      codes[index++] = ALPHABET.charCodeAt((three >> 12) & 0x3f)
      codes[index++] = ALPHABET.charCodeAt((three >> 6) & 0x3f)
      codes[index++] = ALPHABET.charCodeAt(three & 0x3f)
    }
    out += String.fromCharCode(...codes)
  }
  return out
}

/** Decodes unpadded base64url. Throws on any character outside the alphabet. */
export function decodeBase64Url(text: string): Uint8Array {
  const { length } = text
  const out = new Uint8Array(Math.floor((length * 3) / 4))
  let index = 0
  let seen = 0
  const valueAt = (at: number) => VALUES[text.charCodeAt(at)] ?? INVALID
  const whole = length - (length % 4)
  for (let at = 0; at < whole; at += 4) {
    const a = valueAt(at)
    const b = valueAt(at + 1)
    const c = valueAt(at + 2)
    const d = valueAt(at + 3)
    seen |= a | b | c | d
    const four = (a << 18) | (b << 12) | (c << 6) | d
    out[index++] = four >> 16
    out[index++] = four >> 8
    out[index++] = four
  }
  if (length > whole) {
    const a = valueAt(whole)
    const b = valueAt(whole + 1)
    const c = length - whole === 3 ? valueAt(whole + 2) : 0
    seen |= a | b | c
    const last = (a << 18) | (b << 12) | (c << 6)
    out[index++] = last >> 16
    out[index++] = last >> 8
  }
  // A value of the alphabet has none of the two bits only `INVALID` sets. One character left over
  // makes no byte.
  if (seen > 0x3f || length % 4 === 1) throw new Error('Invalid base64url text')
  return out
}
