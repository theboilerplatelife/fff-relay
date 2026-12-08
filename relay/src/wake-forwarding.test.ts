import { randomBytes } from 'node:crypto'
import { encodeBase64Url } from '@domain/index'
import type { ExpoPushToken, ForwardedPushToken, PushToken, WakeToken } from '@domain/index'
import { sealWakeToken, wakeForwarderKeys } from '@infrastructure/crypto/wake-seal'
import { handleWebRequest } from './entry/web'
import { loadPushRecord } from './push.repository'
import { DEFAULT_WAKE_FORWARDER, pushSenderFromEnvironment } from './push/config'
import { forwarderFromEnvironment } from './push/forwarder'
import type { HttpPost } from './push/sender'
import { createDevice, createGroupWith, createTestRelay } from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

// Two relays and Expo, end to end: a self-hosted relay with no push access of its own, FFF's relay
// with the access token and the forwarding seed, and Expo, which records what it is asked to send.

const random = (length: number) => new Uint8Array(randomBytes(length))
const SEED = new Uint8Array(32).fill(11)
const FORWARDER = wakeForwarderKeys(SEED)
const BOBS_PHONE = 'ExponentPushToken[bobs-iphone-0001]'
const KEY_ID = 'k'.repeat(22)
const MS_PER_DAY = 24 * 60 * 60 * 1000
const EXPO_SEND = 'https://exp.host/--/api/v2/push/send'

interface Sent {
  readonly url: string
  readonly body: string
}

let expo: { sent: Sent[]; answer: { status: number; body: string } }
let fff: TestRelay
let selfHosted: TestRelay
let admin: Device
let bob: Device
let groupId: string

/** The internet as the two relays see it: Expo, and FFF's relay at its usual address. */
const internet: HttpPost = async (url, headers, body) => {
  if (url === EXPO_SEND) {
    expo.sent.push({ url, body })
    return expo.answer
  }
  if (!url.startsWith(DEFAULT_WAKE_FORWARDER)) throw new Error(`nothing at ${url}`)
  const path = url.slice(DEFAULT_WAKE_FORWARDER.length)
  const response = await handleWebRequest(
    fff.relay,
    new Request(`https://relay.test${path}`, { method: 'POST', headers, body }),
  )
  return { status: response.status, body: await response.text() }
}

function relays(selfHostedEnv: Record<string, string> = {}) {
  const fffEnv = { FFF_EXPO_ACCESS_TOKEN: 'tok', FFF_WAKE_FORWARD_KEY: encodeBase64Url(SEED) }
  fff = createTestRelay(
    5,
    pushSenderFromEnvironment(fffEnv, internet),
    undefined,
    undefined,
    forwarderFromEnvironment(fffEnv, internet),
  )
  selfHosted = createTestRelay(5, pushSenderFromEnvironment(selfHostedEnv, internet))
}

/** What Bob's phone gives its relay: its push token sealed for the forwarder. */
function sealedToken(ago = 0): ForwardedPushToken {
  const sealedAt = new Date(selfHosted.now().getTime() - ago).toISOString()
  const token: WakeToken = { token: BOBS_PHONE, platform: 'ios', sealedAt }
  return {
    service: 'forwarded',
    keyId: FORWARDER.key.keyId,
    sealed: sealWakeToken(JSON.stringify(token), FORWARDER.key, random),
  }
}

const register = (device: Device, token: PushToken | null) =>
  selfHosted.raw(device, 'PUT', `/v2/groups/${groupId}/push`, JSON.stringify({ token }))

const report = (from: Device, to: readonly Device[]) =>
  selfHosted.connect(from).sync(groupId, {
    have: null,
    put: [
      { kind: 'location', boxes: to.map((d) => ({ to: d.id, keyId: KEY_ID, ciphertext: 'x' })) },
    ],
    drop: [],
  })

/** Everything a relay holds, keys and values, as one text. */
async function everythingIn(relay: TestRelay): Promise<string> {
  const keys = await relay.store.list('')
  const values = await Promise.all(keys.map((key) => relay.store.get(key)))
  return [...keys, ...values].join('\n')
}

async function setUp(selfHostedEnv: Record<string, string> = {}) {
  expo = { sent: [], answer: { status: 200, body: JSON.stringify({ data: [{ status: 'ok' }] }) } }
  relays(selfHostedEnv)
  const group = await createGroupWith(selfHosted, 1)
  admin = group.admin
  bob = group.members[0] ?? createDevice()
  groupId = group.groupId
}

describe('wake-ups forwarded for a self-hosted relay', () => {
  beforeEach(() => setUp())

  it('the relay says it forwards, and names no push service of its own', async () => {
    const synced = await selfHosted.connect(bob).sync(groupId, { have: null, put: [], drop: [] })
    expect(synced.forwards).toBe(true)
    expect(synced).not.toHaveProperty('push')
  })

  it('a member reports → Expo sends Bob exactly one empty wake-up, through FFF’s relay', async () => {
    expect((await register(bob, sealedToken())).status).toBe(200)
    await report(admin, [bob])
    expect(expo.sent.map((sent) => JSON.parse(sent.body))).toEqual([
      [
        {
          to: BOBS_PHONE,
          data: { wake: '1' },
          ttl: 900,
          _contentAvailable: true,
          priority: 'normal',
        },
      ],
    ])
  })

  it('the self-hosted relay never holds the push token, before or after the wake-up', async () => {
    await register(bob, sealedToken())
    expect(await everythingIn(selfHosted)).not.toContain('bobs-iphone')
    await report(admin, [bob])
    expect(await everythingIn(selfHosted)).not.toContain('bobs-iphone')
    expect(await everythingIn(fff)).not.toContain('bobs-iphone')
  })

  it('reports close together → one wake-up a minute, by both relays’ counts', async () => {
    await register(bob, sealedToken())
    await report(admin, [bob])
    selfHosted.advanceMinutes(0.5)
    fff.advanceMinutes(0.5)
    await report(admin, [bob])
    selfHosted.advanceMinutes(0.5)
    fff.advanceMinutes(0.5)
    await report(admin, [bob])
    expect(expo.sent).toHaveLength(2)
  })

  it('Expo says the phone is gone → the self-hosted relay forgets its registration', async () => {
    await register(bob, sealedToken())
    expo.answer = {
      status: 200,
      body: JSON.stringify({
        data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }],
      }),
    }
    await report(admin, [bob])
    expect(await selfHosted.store.list('push/')).toEqual([])
  })

  it('a token sealed more than 30 days ago → gone, forgotten, and nobody woken', async () => {
    await register(bob, sealedToken(30 * MS_PER_DAY + 60_000))
    await report(admin, [bob])
    expect(expo.sent).toEqual([])
    expect(await selfHosted.store.list('push/')).toEqual([])
  })

  it('the forwarder failing → the relay asks again at the next report, even within the minute', async () => {
    await register(bob, sealedToken())
    expo.answer = { status: 500, body: '' }
    await report(admin, [bob])
    expo.answer = { status: 200, body: JSON.stringify({ data: [{ status: 'ok' }] }) }
    selfHosted.advanceMinutes(10 / 60)
    fff.advanceMinutes(10 / 60)
    await report(admin, [bob])
    expect(expo.sent).toHaveLength(2)
    expect(await selfHosted.store.list('push/')).toHaveLength(1)
  })

  it('a raw push token → refused: this relay takes only sealed ones', async () => {
    const raw: ExpoPushToken = { service: 'expo', token: BOBS_PHONE, platform: 'ios' }
    const response = await register(bob, raw)
    expect(response.status).toBe(400)
    expect(await everythingIn(selfHosted)).not.toContain('bobs-iphone')
  })

  it('a raw token kept from when the relay held push access → read, then dropped as gone', async () => {
    // A record as a relay wrote it before forwarding: it still reads, and a relay that can no
    // longer send to it forgets it rather than send it anywhere.
    const raw: ExpoPushToken = { service: 'expo', token: BOBS_PHONE, platform: 'ios' }
    await selfHosted.store.set(
      `push/${groupId}/${bob.id}`,
      JSON.stringify({ token: raw, wokenAt: null }),
    )
    expect(await loadPushRecord(selfHosted.store, groupId, bob.id)).toEqual({
      token: raw,
      wokenAt: null,
    })
    await report(admin, [bob])
    expect(expo.sent).toEqual([])
    expect(await selfHosted.store.list('push/')).toEqual([])
  })
})

describe('wake-ups forwarded → turned off by the relay’s operator', () => {
  beforeEach(() => setUp({ FFF_WAKE_FORWARDER: 'off' }))

  it('the relay offers no wake-ups, takes no sealed token, and sends nothing anywhere', async () => {
    const synced = await selfHosted.connect(bob).sync(groupId, { have: null, put: [], drop: [] })
    expect(synced).not.toHaveProperty('forwards')
    expect(synced).not.toHaveProperty('push')
    expect((await register(bob, sealedToken())).status).toBe(400)
    await report(admin, [bob])
    expect(expo.sent).toEqual([])
  })
})

describe('wake-ups forwarded → FFF’s own relay', () => {
  beforeEach(() => setUp())

  it('keeps waking its own groups directly, and does not offer to forward', async () => {
    const group = await createGroupWith(fff, 1)
    const member = group.members[0] ?? createDevice()
    const synced = await fff.connect(member).sync(group.groupId, { have: null, put: [], drop: [] })
    expect(synced.push).toEqual(['expo'])
    expect(synced).not.toHaveProperty('forwards')
  })
})
