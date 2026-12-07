import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { scryptAsync } from '@noble/hashes/scrypt.js'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import {
  BACKUP_PASSPHRASE_WORDS,
  BACKUP_VERSION,
  MAX_BACKUP_FILE_LENGTH,
  backupFileSchema,
  decodeBase64Url,
  encodeBase64Url,
  normalisePassphrase,
  parseJson,
} from '@domain/index'
import type { BackupFile } from '@domain/index'
import type { RandomBytes } from './random-bytes'
import { utf8 } from './verify'

const KEY_BYTES = 32
const SALT_BYTES = 16
const NONCE_BYTES = 24
/**
 * scrypt's cost for new files: 32 MiB of memory, a second or two on a phone. The passphrase is 66
 * random bits, so a guesser would need far longer than anyone lives even without it.
 */
const SCRYPT = { name: 'scrypt', N: 2 ** 15, r: 8, p: 1 } as const
/** 2,048 words: eleven bits each. */
const WORD_BITS = 0x7ff

/**
 * Six words from the BIP39 English list, each drawn evenly from its 2,048 with two random bytes:
 * 2,048 divides 65,536, so no word is likelier than another.
 */
export function newPassphrase(randomBytes: RandomBytes): string {
  const bytes = randomBytes(BACKUP_PASSPHRASE_WORDS * 2)
  return Array.from({ length: BACKUP_PASSPHRASE_WORDS }, (_, i) => {
    const pair = ((bytes[2 * i] ?? 0) << 8) | (bytes[2 * i + 1] ?? 0)
    return wordlist[pair & WORD_BITS] ?? ''
  }).join(' ')
}

/** The bytes that bind what a file says of itself to its box: change one and it will not open. */
const header = (file: Pick<BackupFile, 'format' | 'v' | 'kdf'>) =>
  utf8(`${file.format}/${String(file.v)}/${file.kdf.name}/${String(file.kdf.N)}/8/1`)

const keyFor = (passphrase: string, salt: Uint8Array, N: number) =>
  scryptAsync(utf8(normalisePassphrase(passphrase)), salt, { N, r: 8, p: 1, dkLen: KEY_BYTES })

/**
 * A backup file: `plaintext` encrypted with XChaCha20-Poly1305 under a key scrypt derives from the
 * passphrase and a random salt. The file names how it was made, and nothing about whose it is.
 */
export async function sealWithPassphrase(
  plaintext: string,
  passphrase: string,
  randomBytes: RandomBytes,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const nonce = randomBytes(NONCE_BYTES)
  const shape = { format: 'fff-backup', v: BACKUP_VERSION, kdf: SCRYPT } as const
  const key = await keyFor(passphrase, salt, SCRYPT.N)
  const box = xchacha20poly1305(key, nonce, header(shape)).encrypt(utf8(plaintext))
  const file: BackupFile = {
    ...shape,
    salt: encodeBase64Url(salt),
    nonce: encodeBase64Url(nonce),
    box: encodeBase64Url(box),
  }
  return JSON.stringify(file)
}

/** What a backup file holds; null when the passphrase is wrong, or the text is not such a file. */
export async function openWithPassphrase(text: string, passphrase: string): Promise<string | null> {
  if (text.length > MAX_BACKUP_FILE_LENGTH * 2) return null
  const parsed = backupFileSchema.safeParse(parseJson(text))
  if (!parsed.success) return null
  const file = parsed.data
  try {
    const key = await keyFor(passphrase, decodeBase64Url(file.salt), file.kdf.N)
    const plain = xchacha20poly1305(key, decodeBase64Url(file.nonce), header(file)).decrypt(
      decodeBase64Url(file.box),
    )
    return new TextDecoder().decode(plain)
  } catch {
    return null
  }
}
