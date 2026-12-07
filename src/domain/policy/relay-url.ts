const HTTPS_URL = /^https:\/\/[^/]/i

/** Plain HTTP is acceptable only to the developer's own machine (or its Android emulator alias). */
const LOOPBACK_URL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.0\.2\.2)(:\d+)?([/?#]|$)/i

/** A relay must be reached over HTTPS, except on the developer's own machine. */
export function isAllowedRelayUrl(url: string): boolean {
  return HTTPS_URL.test(url) || LOOPBACK_URL.test(url)
}
