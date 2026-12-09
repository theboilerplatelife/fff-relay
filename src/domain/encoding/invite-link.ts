import { inviteSchema } from '../schemas/invite.schema'
import type { Invite } from '../schemas/invite.schema'

/**
 * How an invite link begins. Where the app is installed the phone opens it in the app; where it
 * is not, the browser shows getfff.app's page on getting the app. The invite is after the `#`,
 * which a browser never sends to the website, and after a `?`, so that builds which read an
 * invite from after a link's first `?` still read it when it is pasted or scanned.
 */
export const INVITE_LINK_PREFIX = 'https://getfff.app/join#?'

/** How invite links began before, and still may: the app keeps opening them. */
export const LEGACY_INVITE_LINK_PREFIX = 'fff://join?'

/** The links the app opens on the join screen, in either form, with what follows them. */
const JOIN_LINK = /^(?:fff:\/\/join|https:\/\/getfff\.app\/join)\/?(?:$|[?#])/i

const FIELD = {
  relayUrl: 'r',
  groupId: 'g',
  adminId: 'a',
  inviteSeed: 's',
  expiresAt: 'e',
  charterVersion: 'c',
  rosterVersion: 'v',
} as const

/** An invite's fields as `key=value` pairs, each value escaped. A field it lacks is left out. */
function inviteQuery(invite: Invite): string {
  return Object.entries(FIELD)
    .flatMap(([name, key]) => {
      const value = invite[name as keyof Invite]
      return value === undefined ? [] : [`${key}=${encodeURIComponent(value)}`]
    })
    .join('&')
}

/** The link for an invite. A field the invite does not have is left out of it. */
export function formatInviteLink(invite: Invite): string {
  return `${INVITE_LINK_PREFIX}${inviteQuery(invite)}`
}

function readFields(text: string): ReadonlyMap<string, string> | null {
  const fields = new Map<string, string>()
  try {
    for (const pair of text.split('&')) {
      const separator = pair.indexOf('=')
      if (separator > 0) {
        fields.set(pair.slice(0, separator), decodeURIComponent(pair.slice(separator + 1)))
      }
    }
  } catch {
    return null
  }
  return fields
}

function inviteFrom(fields: ReadonlyMap<string, string> | null): Invite | null {
  if (!fields) return null
  const parsed = inviteSchema.safeParse({
    relayUrl: fields.get(FIELD.relayUrl),
    groupId: fields.get(FIELD.groupId),
    adminId: fields.get(FIELD.adminId),
    inviteSeed: fields.get(FIELD.inviteSeed),
    expiresAt: fields.get(FIELD.expiresAt),
    charterVersion: fields.get(FIELD.charterVersion),
    rosterVersion: fields.get(FIELD.rosterVersion),
  })
  return parsed.success ? parsed.data : null
}

/**
 * Where a link's fields may be, in the order they are looked for: after its first `#` (and one
 * `?` straight after it), where links carry them now, so text an app adds before the `#`, such
 * as `?fbclid=…`, is passed over; then between its first `?` and any `#` after it, where
 * `fff://join?…` links carry them.
 */
function fieldTexts(text: string): readonly string[] {
  const hash = text.indexOf('#')
  const query = text.indexOf('?')
  return [
    ...(hash < 0 ? [] : [text.slice(hash + 1).replace(/^\?/, '')]),
    ...(query < 0 ? [] : [text.slice(query + 1, hash > query ? hash : text.length)]),
  ]
}

/** Reads an invite from a link or scanned QR text. Returns null if it is not a valid invite. */
export function parseInviteLink(link: string): Invite | null {
  for (const text of fieldTexts(link.trim())) {
    const invite = inviteFrom(readFields(text))
    if (invite) return invite
  }
  return null
}

/** Fields as `key=value` pairs, each value escaped again. */
function asQuery(fields: ReadonlyMap<string, string>): string {
  return [...fields].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
}

/** An invite link inside other text, in either form, up to the first space after it. */
const LINK_IN_TEXT = /(?:https:\/\/getfff\.app|fff:\/)\/join\/?[?#]\S*/gi

/**
 * Punctuation that ends a sentence or closes brackets straight after a link. A link's last field
 * ends in a letter or digit, so none of it is ever the link's own.
 */
const TRAILING = /[.,;:!?)\]>}"'”’]+$/

/**
 * The first invite link in some text, such as a whole message copied with one: the link alone,
 * without the words or punctuation around it, or null when the text holds none that reads as an
 * invite.
 */
export function findInviteLink(text: string): string | null {
  for (const [match] of text.matchAll(LINK_IN_TEXT)) {
    const link = match.replace(TRAILING, '')
    if (parseInviteLink(link)) return link
  }
  return null
}

/**
 * What the join screen is handed for fields that were in a link but could not be read: a field
 * that is no part of an invite, so the screen refuses it as it does any link that is not one.
 */
const UNREADABLE_QUERY = 'cut=1'

/**
 * The join screen's own path for a link the phone opens the app with, or null for a link that is
 * not to the join screen. An invite link in either form gives `/join?` and the invite's fields,
 * escaped as `formatInviteLink` escapes them. One whose fields are not an invite, as when a link
 * was cut short on its way, gives `/join?` and those fields as they are, so the screen asks for a
 * name and then says the invite is not valid, rather than open the scanner as if no link had been
 * tapped; so does one whose fields cannot be read at all, as when it was cut inside a `%` escape
 * (`UNREADABLE_QUERY`). Only a link with nothing after its `#` or `?` gives `/join` alone. Expo
 * Router would otherwise read the `#` part as a parameter of its own, and unescape the fields of
 * an `fff://` link before splitting them.
 */
export function joinPathFor(url: string): string | null {
  if (!JOIN_LINK.test(url)) return null
  const invite = parseInviteLink(url)
  if (invite) return `/join?${inviteQuery(invite)}`
  const text = fieldTexts(url)[0] ?? ''
  const fields = readFields(text)
  const query = fields ? asQuery(fields) : ''
  if (query !== '') return `/join?${query}`
  return text === '' ? '/join' : `/join?${UNREADABLE_QUERY}`
}
