const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const VALID = /^[A-Za-z0-9_-]*$/
const BITS_PER_CHAR = 6
const BITS_PER_BYTE = 8

export function encodeBase64Url(bytes: Uint8Array): string {
  let out = ''
  let buffer = 0
  let bits = 0
  for (const byte of bytes) {
    buffer = ((buffer << BITS_PER_BYTE) | byte) & 0xffff
    bits += BITS_PER_BYTE
    while (bits >= BITS_PER_CHAR) {
      bits -= BITS_PER_CHAR
      out += ALPHABET.charAt((buffer >> bits) & 0x3f)
    }
  }
  if (bits > 0) out += ALPHABET.charAt((buffer << (BITS_PER_CHAR - bits)) & 0x3f)
  return out
}

/** Decodes unpadded base64url. Throws on any character outside the alphabet. */
export function decodeBase64Url(text: string): Uint8Array {
  if (!VALID.test(text) || text.length % 4 === 1) throw new Error('Invalid base64url text')
  const out = new Uint8Array(Math.floor((text.length * BITS_PER_CHAR) / BITS_PER_BYTE))
  let buffer = 0
  let bits = 0
  let index = 0
  for (const char of text) {
    buffer = ((buffer << BITS_PER_CHAR) | ALPHABET.indexOf(char)) & 0xffff
    bits += BITS_PER_CHAR
    if (bits >= BITS_PER_BYTE) {
      bits -= BITS_PER_BYTE
      out[index++] = (buffer >> bits) & 0xff
    }
  }
  return out
}
