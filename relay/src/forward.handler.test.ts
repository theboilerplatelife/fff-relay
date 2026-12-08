import { randomBytes } from 'node:crypto'
import { encodeBase64Url } from '@domain/index'
import type { ForwardRequest, WakeToken } from '@domain/index'
import { sealWakeToken, wakeForwarderKeys } from '@infrastructure/crypto/wake-seal'
import { MAX_FORWARD_BODY_LENGTH } from './forward.handler'
import { forwarderFromEnvironment } from './push/forwarder'
import type { Forwarder } from './push/forwarder'
import type { HttpResponse } from './push/sender'
import { createTestRelay } from './testing/harness'
import type { TestRelay } from './testing/harness'

const random = (length: number) => new Uint8Array(randomBytes(length))
const SEED = new Uint8Array(32).fill(5)
const PREVIOUS_SEED = new Uint8Array(32).fill(6)
const KEYS = wakeForwarderKeys(SEED)
const PHONE = 'ExponentPushToken[bobs-iphone-0001]'
const OTHER_PHONE = 'ExpoPushToken[carols-android-02]'
const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Expo as the forwarder reaches it: records each push and answers with a ticket. */
function fakeExpo() {
  const expo = {
    sent: [] as unknown[],
    answer: { status: 200, body: JSON.stringify({ data: [{ status: 'ok' }] }) } as HttpResponse,
    post: (_url: string, _headers: Readonly<Record<string, string>>, body: string) => {
      expo.sent.push(...(JSON.parse(body) as unknown[]))
      return Promise.resolve(expo.answer)
    },
  }
  return expo
}

function forwarderWith(post: ReturnType<typeof fakeExpo>['post'], env = {}): Forwarder {
  const forwarder = forwarderFromEnvironment(
    {
      FFF_EXPO_ACCESS_TOKEN: 'tok',
      FFF_WAKE_FORWARD_KEY: encodeBase64Url(SEED),
      FFF_WAKE_FORWARD_KEY_PREVIOUS: encodeBase64Url(PREVIOUS_SEED),
      ...env,
    },
    post,
  )
  if (!forwarder) throw new Error('no forwarder')
  return forwarder
}

let expo: ReturnType<typeof fakeExpo>
let test: TestRelay

beforeEach(() => {
  expo = fakeExpo()
  test = createTestRelay(5, null, undefined, undefined, forwarderWith(expo.post))
})

/** What a phone gives its relay: its token sealed for the forwarder, sealed `ago` ms before now. */
function sealed(token = PHONE, ago = 0, keys = KEYS, platform: WakeToken['platform'] = 'ios') {
  const sealedAt = new Date(test.now().getTime() - ago).toISOString()
  const plaintext = JSON.stringify({ token, platform, sealedAt } satisfies WakeToken)
  return { keyId: keys.key.keyId, sealed: sealWakeToken(plaintext, keys.key, random) }
}

const forward = (body: ForwardRequest | string, relay = test) =>
  relay.relay({
    method: 'POST',
    path: '/v2/forward',
    headers: {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const outcomeOf = async (body: ForwardRequest | string) =>
  (JSON.parse((await forward(body)).body) as { outcome: string }).outcome

describe('relay → forwarding a wake-up', () => {
  it('a sealed token → Expo gets one empty wake-up for that phone, and the answer is sent', async () => {
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(expo.sent).toEqual([
      { to: PHONE, data: { wake: '1' }, ttl: 900, _contentAvailable: true, priority: 'normal' },
    ])
  })

  it('an Android phone’s → its own kind of wake-up', async () => {
    await forward(sealed(OTHER_PHONE, 0, KEYS, 'android'))
    expect(expo.sent).toEqual([
      { to: OTHER_PHONE, data: { wake: '1' }, ttl: 900, priority: 'high' },
    ])
  })

  it('sealed to the key before the current one → still sent, during a rotation', async () => {
    expect(await outcomeOf(sealed(PHONE, 0, wakeForwarderKeys(PREVIOUS_SEED)))).toBe('sent')
  })

  it('health → names the keys it opens tokens with, by public id, so a build can be checked', async () => {
    const response = await test.relay({ method: 'GET', path: '/v2/health', headers: {}, body: '' })
    expect(JSON.parse(response.body)).toEqual({
      ok: true,
      protocol: 3,
      forwarderKeys: [KEYS.key.keyId, wakeForwarderKeys(PREVIOUS_SEED).key.keyId],
    })
  })

  it('on a relay that forwards nothing → no such route', async () => {
    const plain = createTestRelay()
    const response = await forward(sealed(), plain)
    expect(response.status).toBe(404)
    expect(JSON.parse(response.body)).toMatchObject({ code: 'not_found' })
  })

  it('asked with anything but POST → no such route', async () => {
    const response = await test.relay({ method: 'GET', path: '/v2/forward', headers: {}, body: '' })
    expect(response.status).toBe(404)
  })

  it('a token another forwarder’s key sealed → gone, and nothing sent', async () => {
    const stranger = wakeForwarderKeys(new Uint8Array(32).fill(7))
    expect(await outcomeOf(sealed(PHONE, 0, stranger))).toBe('gone')
    expect(await outcomeOf({ ...sealed(PHONE, 0, stranger), keyId: KEYS.key.keyId })).toBe('gone')
    expect(expo.sent).toEqual([])
  })

  it('a sealed token altered on the way → gone', async () => {
    const token = sealed()
    const altered = `${token.sealed.slice(0, 100)}${token.sealed[100] === 'A' ? 'B' : 'A'}${token.sealed.slice(101)}`
    expect(await outcomeOf({ ...token, sealed: altered })).toBe('gone')
    expect(expo.sent).toEqual([])
  })

  it('something sealed to the key that is not a phone’s token → gone', async () => {
    const box = sealWakeToken(JSON.stringify({ token: 'not one' }), KEYS.key, random)
    expect(await outcomeOf({ keyId: KEYS.key.keyId, sealed: box })).toBe('gone')
    const notJson = sealWakeToken('not json', KEYS.key, random)
    expect(await outcomeOf({ keyId: KEYS.key.keyId, sealed: notJson })).toBe('gone')
    expect(expo.sent).toEqual([])
  })

  it('sealed 30 days ago → sent; any longer ago → gone', async () => {
    expect(await outcomeOf(sealed(PHONE, 30 * MS_PER_DAY))).toBe('sent')
    expect(await outcomeOf(sealed(OTHER_PHONE, 30 * MS_PER_DAY + 1))).toBe('gone')
    expect(expo.sent).toHaveLength(1)
  })

  it('dated up to an hour ahead, for a phone’s clock → sent; further ahead → gone', async () => {
    expect(await outcomeOf(sealed(PHONE, -60 * 60 * 1000))).toBe('sent')
    expect(await outcomeOf(sealed(OTHER_PHONE, -60 * 60 * 1000 - 1))).toBe('gone')
    expect(await outcomeOf(sealed(OTHER_PHONE, -365 * MS_PER_DAY))).toBe('gone')
    expect(expo.sent).toHaveLength(1)
  })

  it('Expo says the phone is gone → gone; Expo fails → failed', async () => {
    expo.answer = {
      status: 200,
      body: JSON.stringify({
        data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }],
      }),
    }
    expect(await outcomeOf(sealed())).toBe('gone')
    expo.answer = { status: 500, body: '' }
    expect(await outcomeOf(sealed(OTHER_PHONE))).toBe('failed')
  })

  it('Expo fails → the minute is given back: asked again 10 seconds later, Expo is asked again', async () => {
    expo.answer = { status: 500, body: '' }
    expect(await outcomeOf(sealed())).toBe('failed')
    test.advanceMinutes(10 / 60)
    expo.answer = { status: 200, body: JSON.stringify({ data: [{ status: 'ok' }] }) }
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(expo.sent).toHaveLength(2)
  })

  it('gone → the minute is kept: the phone is not asked for again within it', async () => {
    expo.answer = {
      status: 200,
      body: JSON.stringify({
        data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }],
      }),
    }
    expect(await outcomeOf(sealed())).toBe('gone')
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(expo.sent).toHaveLength(1)
  })
})

describe('relay → forwarding → refusing junk before any cryptography', () => {
  let opened: number

  beforeEach(() => {
    opened = 0
    const forwarder = forwarderWith(expo.post)
    const keys = new (class extends Map<string, typeof KEYS> {
      override get(keyId: string) {
        opened += 1
        return super.get(keyId)
      }
    })(forwarder.keys)
    test = createTestRelay(5, null, undefined, undefined, { ...forwarder, keys })
  })

  it.each([
    ['a body too long', 'x'.repeat(MAX_FORWARD_BODY_LENGTH + 1)],
    ['not JSON', '{"keyId":'],
    ['nothing', ''],
    ['no sealed token', JSON.stringify({ keyId: KEYS.key.keyId })],
    ['a raw push token', JSON.stringify({ service: 'expo', token: PHONE, platform: 'ios' })],
    ['a key id of another length', JSON.stringify({ keyId: 'k', sealed: 'A'.repeat(1547) })],
    ['a sealed token too short', JSON.stringify({ keyId: KEYS.key.keyId, sealed: 'A'.repeat(9) })],
    [
      'a sealed token too long',
      JSON.stringify({ keyId: KEYS.key.keyId, sealed: 'A'.repeat(2049) }),
    ],
    [
      'a sealed token not in base64url',
      JSON.stringify({ keyId: KEYS.key.keyId, sealed: '+'.repeat(1600) }),
    ],
  ])('%s → bad request, and no key so much as looked up', async (_case, body) => {
    const response = await forward(body)
    expect(response.status).toBe(400)
    expect(JSON.parse(response.body)).toMatchObject({ code: 'bad_request' })
    expect(opened).toBe(0)
    expect(expo.sent).toEqual([])
  })

  it('a well-formed one → looked up and opened', async () => {
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(opened).toBe(1)
  })
})

describe('relay → forwarding → once a minute for each phone', () => {
  it('the same phone again within the minute → sent, as it was, and woken once', async () => {
    expect(await outcomeOf(sealed())).toBe('sent')
    test.advanceMinutes(0.9)
    // The answer says nothing of who had it woken: a relay cannot tell another relay asked.
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(expo.sent).toHaveLength(1)
  })

  it('a minute later → woken again', async () => {
    await forward(sealed())
    test.advanceMinutes(1)
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(expo.sent).toHaveLength(2)
  })

  it('the same phone sealed twice, or to the key before → still the same phone', async () => {
    await forward(sealed())
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(await outcomeOf(sealed(PHONE, 0, wakeForwarderKeys(PREVIOUS_SEED)))).toBe('sent')
    expect(expo.sent).toHaveLength(1)
  })

  it('the minute running across the hour → still once', async () => {
    test.advanceMinutes(59.5)
    expect(await outcomeOf(sealed())).toBe('sent')
    test.advanceMinutes(0.75)
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(expo.sent).toHaveLength(1)
    test.advanceMinutes(0.25)
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(expo.sent).toHaveLength(2)
  })

  it('two phones → each woken', async () => {
    expect(await outcomeOf(sealed())).toBe('sent')
    expect(await outcomeOf(sealed(OTHER_PHONE))).toBe('sent')
  })

  it('two relays asking for the same phone at once → woken once', async () => {
    const outcomes = await Promise.all([outcomeOf(sealed()), outcomeOf(sealed())])
    expect(outcomes).toEqual(['sent', 'sent'])
    expect(expo.sent).toHaveLength(1)
  })
})

describe('relay → forwarding → the daily cap', () => {
  beforeEach(() => {
    test = createTestRelay(
      5,
      null,
      undefined,
      undefined,
      forwarderWith(expo.post, {
        FFF_WAKE_FORWARD_DAILY_CAP: '2',
      }),
    )
  })

  const phone = (n: number) => `ExpoPushToken[phone-number-${n}]`

  it('Expo failing on retry after retry → spends none of the cap, so phones are woken after', async () => {
    expo.answer = { status: 500, body: '' }
    for (let retry = 0; retry < 5; retry += 1) {
      expect(await outcomeOf(sealed(phone(1)))).toBe('failed')
      test.advanceMinutes(10 / 60)
    }
    expect(expo.sent).toHaveLength(5)
    expect(await test.store.get('forward/count/2026-11-29')).toBe(JSON.stringify({ count: 0 }))

    expo.answer = { status: 200, body: JSON.stringify({ data: [{ status: 'ok' }] }) }
    expect(await outcomeOf(sealed(phone(1)))).toBe('sent')
    expect(await outcomeOf(sealed(phone(2)))).toBe('sent')
    expect(await outcomeOf(sealed(phone(3)))).toBe('failed')
  })

  it('past the cap → failed until midnight UTC, then sent again', async () => {
    expect(await outcomeOf(sealed(phone(1)))).toBe('sent')
    expect(await outcomeOf(sealed(phone(2)))).toBe('sent')
    expect(await outcomeOf(sealed(phone(3)))).toBe('failed')
    expect(expo.sent).toHaveLength(2)
    test.advanceHours(13.9) // 23:54 UTC
    expect(await outcomeOf(sealed(phone(4)))).toBe('failed')
    test.advanceHours(0.1) // midnight
    expect(await outcomeOf(sealed(phone(5)))).toBe('sent')
  })

  it('wake-ups Expo answers gone count: the cap is on what Expo took', async () => {
    expo.answer = {
      status: 200,
      body: JSON.stringify({
        data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }],
      }),
    }
    expect(await outcomeOf(sealed(phone(1)))).toBe('gone')
    expect(await outcomeOf(sealed(phone(2)))).toBe('gone')
    expo.answer = { status: 200, body: JSON.stringify({ data: [{ status: 'ok' }] }) }
    expect(await outcomeOf(sealed(phone(3)))).toBe('failed')
    expect(expo.sent).toHaveLength(2)
  })

  it('a count changed by others while it is being written → read again and counted once', async () => {
    let interfere = 2
    const set = test.store.setIfUnchanged.bind(test.store)
    test.store.setIfUnchanged = async (key, value, mark) => {
      if (key.startsWith('forward/count/') && interfere > 0) {
        interfere -= 1
        await test.store.set(key, JSON.stringify({ count: 0 }))
      }
      return set(key, value, mark)
    }
    expect(await outcomeOf(sealed(phone(1)))).toBe('sent')
    expect(JSON.parse((await test.store.get('forward/count/2026-11-29')) ?? '')).toEqual({
      count: 1,
    })
  })

  it('past the cap → turned away before the token is opened or anything noted', async () => {
    await forward(sealed(phone(1)))
    await forward(sealed(phone(2)))
    const notes = await test.store.list('forward/wake/')
    // A token that would open as nothing at all is answered as any other: nothing was opened.
    const unopenable = { keyId: KEYS.key.keyId, sealed: 'A'.repeat(1547) }
    expect(await outcomeOf(unopenable)).toBe('failed')
    expect(await outcomeOf(sealed(phone(3)))).toBe('failed')
    expect(await test.store.list('forward/wake/')).toEqual(notes)
  })

  it('under the cap, a token that does not open → gone, counting nothing', async () => {
    expect(await outcomeOf({ keyId: KEYS.key.keyId, sealed: 'A'.repeat(1547) })).toBe('gone')
    expect(await test.store.get('forward/count/2026-11-29')).toBeNull()
  })

  it('a count it never manages to write → failed, sending nothing', async () => {
    const set = test.store.setIfUnchanged.bind(test.store)
    test.store.setIfUnchanged = (key, value, mark) =>
      key.startsWith('forward/count/') ? Promise.resolve(false) : set(key, value, mark)
    expect(await outcomeOf(sealed(phone(1)))).toBe('failed')
    expect(expo.sent).toEqual([])
    // Nothing was sent, so the minute it noted is given back.
    expect(await test.store.list('forward/wake/')).toEqual([])
  })
})

describe('relay → forwarding → what the forwarder keeps', () => {
  it('no token, sealed or not: a keyed hash under the hour, and the day’s count', async () => {
    const token = sealed()
    await forward(token)
    const keys = await test.store.list('')
    const values = await Promise.all(keys.map((key) => test.store.get(key)))
    const everything = [...keys, ...values].join('\n')
    expect(everything).not.toContain('bobs-iphone')
    expect(everything).not.toContain(token.sealed.slice(0, 64))
    expect([...keys].sort()).toEqual([
      'forward/count/2026-11-29',
      expect.stringMatching(/^forward\/tidied$/),
      expect.stringMatching(/^forward\/wake\/2026-11-29T10\/[A-Za-z0-9_-]{43}$/),
    ])
  })

  it('a day after a wake-up, within the hour → its note and the day’s count removed', async () => {
    await forward(sealed())
    test.advanceHours(23)
    await forward(sealed(OTHER_PHONE))
    test.advanceHours(2) // 11:00 the next day: Bob's note, from 10:00, is a day and an hour old.
    await test.relay({ method: 'GET', path: '/v2/health', headers: {}, body: '' })
    const kept = await test.store.list('forward/')
    expect(kept.filter((key) => key.startsWith('forward/wake/2026-11-29T10'))).toEqual([])
    expect(kept.filter((key) => key.startsWith('forward/wake/2026-11-30T09'))).toHaveLength(1)
    expect(kept.filter((key) => key.startsWith('forward/count/'))).toEqual([
      'forward/count/2026-11-30',
    ])
  })

  it('many notes due at once → all removed', async () => {
    const tags = Array.from({ length: 120 }, (_, n) => `forward/wake/2026-11-29T10/tag-${n}`)
    await Promise.all(
      tags.map((key) => test.store.set(key, '{"wokenAt":"2026-11-29T10:00:00.000Z"}')),
    )
    test.advanceHours(25)
    await test.relay({ method: 'GET', path: '/v2/health', headers: {}, body: '' })
    expect(await test.store.list('forward/wake/')).toEqual([])
  })

  it('a note less than a day old → kept', async () => {
    test.advanceMinutes(59)
    await forward(sealed())
    test.advanceHours(24) // 10:59 the next day: Bob's note is 24 hours old, but its hour is not.
    await test.relay({ method: 'GET', path: '/v2/health', headers: {}, body: '' })
    expect(await test.store.list('forward/wake/')).toHaveLength(1)
  })

  it('looked at once an hour: a second look within it changes nothing', async () => {
    const forwarder = forwarderWith(expo.post)
    test = createTestRelay(5, null, undefined, undefined, {
      ...forwarder,
      dueForTidy: () => true,
    })
    await forward(sealed())
    test.advanceHours(26)
    await test.store.set('forward/tidied', JSON.stringify({ hour: '2026-11-30T12' }))
    await test.relay({ method: 'GET', path: '/v2/health', headers: {}, body: '' })
    expect(await test.store.list('forward/wake/')).toHaveLength(1)
  })

  it('a store that fails while tidying → the request still answered', async () => {
    test.store.list = () => Promise.reject(new Error('store down'))
    test.advanceHours(2)
    const response = await test.relay({ method: 'GET', path: '/v2/health', headers: {}, body: '' })
    expect(response.status).toBe(200)
  })
})
