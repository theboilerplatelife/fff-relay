import { inviteSchema } from '../schemas/invite.schema'
import type { Invite } from '../schemas/invite.schema'

export const INVITE_LINK_PREFIX = 'fff://join?'

const FIELD = {
  relayUrl: 'r',
  groupId: 'g',
  adminId: 'a',
  inviteSeed: 's',
  expiresAt: 'e',
  charterVersion: 'c',
  rosterVersion: 'v',
} as const

/** The link for an invite. A field the invite does not have is left out of it. */
export function formatInviteLink(invite: Invite): string {
  const query = Object.entries(FIELD)
    .flatMap(([name, key]) => {
      const value = invite[name as keyof Invite]
      return value === undefined ? [] : [`${key}=${encodeURIComponent(value)}`]
    })
    .join('&')
  return `${INVITE_LINK_PREFIX}${query}`
}

function readQuery(link: string): ReadonlyMap<string, string> | null {
  const start = link.indexOf('?')
  if (start < 0) return null
  const fields = new Map<string, string>()
  try {
    for (const pair of link.slice(start + 1).split('&')) {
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

/** Reads an invite from a link or scanned QR text. Returns null if it is not a valid invite. */
export function parseInviteLink(link: string): Invite | null {
  const fields = readQuery(link.trim())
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
