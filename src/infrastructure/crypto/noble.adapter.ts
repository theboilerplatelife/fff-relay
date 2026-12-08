import { encodeBase64Url } from '@domain/index'
import type { CryptoProvider } from './crypto.provider'
import {
  keyBundleFromSeed,
  openHybrid,
  openWithKey,
  ownPairKeyFromSeed,
  sealHybrid,
  sealWithKey,
  signEd25519,
  signHybrid,
  signingKeysFromSeed,
} from './hybrid'
import { newPassphrase, openWithPassphrase, sealWithPassphrase } from './passphrase-box'
import type { RandomBytes } from './random-bytes'
import { hashText, inviteIdOf, memberIdOf, verifyHybrid, verifySigned } from './verify'
import { sealWakeToken } from './wake-seal'

const KEY_BYTES = 32
const ID_BYTES = 16

/**
 * CryptoProvider built on the @noble libraries: the audited curves, hashes and ciphers, and the
 * self-audited post-quantum ones. Randomness is injected.
 */
export function createNobleCrypto(randomBytes: RandomBytes): CryptoProvider {
  return {
    generateSeed: () => encodeBase64Url(randomBytes(KEY_BYTES)),
    randomId: () => encodeBase64Url(randomBytes(ID_BYTES)),
    sign: signEd25519,
    verify: verifySigned,
    hash: hashText,
    newPassphrase: () => newPassphrase(randomBytes),
    sealWithPassphrase: (plaintext, passphrase) =>
      sealWithPassphrase(plaintext, passphrase, randomBytes),
    openWithPassphrase,
    keyBundle: keyBundleFromSeed,
    signingKeys: signingKeysFromSeed,
    memberIdOf,
    inviteIdOf,
    signHybrid: (context, payload, seed) => signHybrid(context, payload, seed, randomBytes),
    verifyHybrid,
    sealHybrid: (plaintext, recipient) => sealHybrid(plaintext, recipient, randomBytes),
    openHybrid,
    newPairKey: () => encodeBase64Url(randomBytes(KEY_BYTES)),
    ownPairKey: ownPairKeyFromSeed,
    sealWithKey: (plaintext, key, associated) =>
      sealWithKey(plaintext, key, associated, randomBytes),
    openWithKey,
    sealWakeToken: (plaintext, forwarder) => sealWakeToken(plaintext, forwarder, randomBytes),
  }
}
