import { randomBytes } from 'node:crypto'
import {
  REQUEST_HEADER,
  formatInviteLink,
  initialRoster,
  requestSigningPayload,
  withInvite,
} from '@domain/index'
import type { Admission, HybridSigned, KeyBundle, Roster } from '@domain/index'
import { createNobleCrypto } from '@infrastructure/crypto/noble.adapter'
import { createHttpRelay } from '@infrastructure/relay/http-relay.adapter'
import type { RelayProvider } from '@infrastructure/relay/relay.provider'
import { handleWebRequest } from '../entry/web'
import { createRelay } from '../relay'
import type { Forwarder } from '../push/forwarder'
import type { PushSender } from '../push/sender'
import type { Relay, RelayResponse } from '../relay'
import type { RelayStore } from '../store'
import { createMemoryStore } from '../stores/memory.store'
import { rememberingCrypto } from './remembering-crypto'

/** The pair key every stand-in box in the relay's tests names. */
export const KEY_ID = 'k'.repeat(22)

export const crypto = rememberingCrypto(
  createNobleCrypto((length) => new Uint8Array(randomBytes(length))),
)
export const RELAY_URL = 'https://relay.test'
export const START = '2026-11-29T10:00:00.000Z'
const MS_PER_HOUR = 60 * 60 * 1000

export interface Device {
  readonly seed: string
  /** The fingerprint of `keys`. */
  readonly id: string
  readonly keys: KeyBundle
}

/** The device a seed makes: its keys, and the member id they give it. */
export function deviceOf(seed: string): Device {
  const keys = crypto.keyBundle(seed)
  return { seed, id: crypto.memberIdOf(keys), keys }
}

export function createDevice(): Device {
  return deviceOf(crypto.generateSeed())
}

/** A relay on an in-memory store with a clock the test controls. */
export function createTestRelay(
  maxGroups = 5,
  push: PushSender | null = null,
  defer?: (work: Promise<unknown>) => void,
  idleDays?: number,
  forwarder: Forwarder | null = null,
) {
  const store: RelayStore = createMemoryStore()
  const clock = { now: new Date(START) }
  const relay: Relay = createRelay({
    store,
    maxGroups,
    now: () => clock.now,
    push,
    forwarder,
    ...(defer ? { defer } : {}),
    ...(idleDays === undefined ? {} : { idleDays }),
  })
  const fetchViaRelay = (async (input: RequestInfo | URL, init?: RequestInit) =>
    handleWebRequest(relay, new Request(input, init))) as typeof fetch

  return {
    store,
    relay,
    fetch: fetchViaRelay,
    now: () => clock.now,
    advanceHours(hours: number) {
      clock.now = new Date(clock.now.getTime() + hours * MS_PER_HOUR)
    },
    advanceMinutes(minutes: number) {
      clock.now = new Date(clock.now.getTime() + (minutes * MS_PER_HOUR) / 60)
    },
    connect(device: Device, relayUrl = RELAY_URL): RelayProvider {
      return createHttpRelay({
        relayUrl,
        seed: device.seed,
        crypto,
        fetch: fetchViaRelay,
        now: () => clock.now,
      })
    },
    /** Sends a hand-built request, signed unless `headers` overrides it. */
    raw(
      device: Device,
      method: string,
      path: string,
      body = '',
      headers?: Record<string, string>,
    ): Promise<RelayResponse> {
      const time = clock.now.toISOString()
      const payload = requestSigningPayload({ method, path, time, bodyHash: crypto.hash(body) })
      const signed = {
        [REQUEST_HEADER.member]: device.id,
        [REQUEST_HEADER.time]: time,
        [REQUEST_HEADER.signature]: crypto.sign('request', payload, device.seed).signature,
      }
      return relay({ method, path, body, headers: headers ?? signed })
    },
  }
}
export type TestRelay = ReturnType<typeof createTestRelay>

export function signRoster(roster: Roster, admin: Device): HybridSigned {
  return crypto.signHybrid('roster', JSON.stringify(roster), admin.seed)
}

export function newGroupRoster(admin: Device, now: Date): Roster {
  return initialRoster(crypto.randomId(), admin, now)
}

/** The id of the invite a seed makes. */
export const inviteIdOf = (inviteSeed: string) => crypto.inviteIdOf(crypto.signingKeys(inviteSeed))

/** Adds an invite to a roster, returning the next roster and the invite's secret. */
export function addInvite(roster: Roster, now: Date, hoursValid = 48) {
  const inviteSeed = crypto.generateSeed()
  const expiresAt = new Date(now.getTime() + hoursValid * MS_PER_HOUR).toISOString()
  const next = withInvite(
    roster,
    { id: inviteIdOf(inviteSeed), expiresAt, canSee: 'everyone' },
    now,
  )
  const link = formatInviteLink({
    relayUrl: RELAY_URL,
    groupId: roster.groupId,
    adminId: roster.adminId,
    inviteSeed,
    expiresAt,
  })
  return { roster: next, inviteSeed, link }
}

export function signAdmission(
  roster: Roster,
  inviteSeed: string,
  member: Device,
  now: Date,
  overrides: Partial<Admission> = {},
): HybridSigned {
  const inviteKeys = crypto.signingKeys(inviteSeed)
  const admission: Admission = {
    v: 3,
    groupId: roster.groupId,
    inviteId: crypto.inviteIdOf(inviteKeys),
    inviteKeys,
    memberId: member.id,
    keys: member.keys,
    admittedAt: now.toISOString(),
    ...overrides,
  }
  return crypto.signHybrid('admission', JSON.stringify(admission), inviteSeed)
}

/** Creates a group whose admin has already admitted `count` other devices. */
export async function createGroupWith(test: TestRelay, count: number) {
  const admin = createDevice()
  let roster = newGroupRoster(admin, test.now())
  await test.connect(admin).createGroup(signRoster(roster, admin))
  const members: Device[] = []
  for (let i = 0; i < count; i++) {
    const invited = addInvite(roster, test.now())
    roster = invited.roster
    await test.connect(admin).replaceRoster(roster.groupId, signRoster(roster, admin))
    const member = createDevice()
    const admission = signAdmission(roster, invited.inviteSeed, member, test.now())
    await test.connect(member).join(roster.groupId, admission)
    members.push(member)
  }
  return { admin, members, roster, groupId: roster.groupId }
}
