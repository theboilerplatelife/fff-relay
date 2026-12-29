import type { KeyBundle, SigningKeys } from '@domain/index'
import type { CryptoProvider } from '@infrastructure/crypto/crypto.provider'

/**
 * The same cryptography, remembering what it has worked out. A test has a whole group of phones in
 * one process, and at every sync each opens the same boxes and fingerprints the same keys again;
 * post-quantum work in plain JavaScript made that most of the time the tests took.
 *
 * No answer changes. Only functions whose answer depends on nothing but their input are remembered,
 * by the whole of that input, and only answers the real ones gave, or, for a box sealed here, the
 * text that went into it, given back only to the seed whose key it was sealed for. Anything else (an
 * altered box, another phone's seed) goes to the real function. Signing, sealing and checking
 * signatures always run. The tests of the cryptography itself (`src/infrastructure/crypto/`) do not
 * use this.
 */
export function rememberingCrypto(real: CryptoProvider): CryptoProvider {
  const memberIds = new Map<string, string>()
  const inviteIds = new Map<string, string>()
  const opened = new Map<string, string>()
  const boxKey = (ciphertext: string, kem: string) => `${kem}\n${ciphertext}`

  return {
    ...real,
    memberIdOf: (bundle: KeyBundle) =>
      remember(memberIds, JSON.stringify([bundle.ed, bundle.kem, bundle.dsa]), () =>
        real.memberIdOf(bundle),
      ),
    inviteIdOf: (keys: SigningKeys) =>
      remember(inviteIds, JSON.stringify([keys.ed, keys.dsa]), () => real.inviteIdOf(keys)),
    sealHybrid: (plaintext, recipient) => {
      const ciphertext = real.sealHybrid(plaintext, recipient)
      opened.set(boxKey(ciphertext, recipient.kem), plaintext)
      return ciphertext
    },
    openHybrid: (ciphertext, seed) => {
      const key = boxKey(ciphertext, real.keyBundle(seed).kem)
      const known = opened.get(key)
      if (known !== undefined) return known
      const plaintext = real.openHybrid(ciphertext, seed)
      if (plaintext !== null) opened.set(key, plaintext)
      return plaintext
    },
  }
}

function remember(known: Map<string, string>, key: string, work: () => string): string {
  const before = known.get(key)
  if (before !== undefined) return before
  const answer = work()
  known.set(key, answer)
  return answer
}
