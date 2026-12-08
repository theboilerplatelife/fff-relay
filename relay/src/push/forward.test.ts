import { encodeBase64Url } from '@domain/index'
import type { ForwardedPushToken } from '@domain/index'
import { wakeForwarderKeys } from '@infrastructure/crypto/wake-seal'
import { createForwardingWake } from './forward-client'
import { forwarderFromEnvironment } from './forwarder'
import type { HttpResponse } from './sender'

const SEALED: ForwardedPushToken = {
  service: 'forwarded',
  keyId: 'k'.repeat(22),
  sealed: 'A'.repeat(1547),
}
const SEED = new Uint8Array(32).fill(3)
const PREVIOUS = new Uint8Array(32).fill(4)

interface Call {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

function network(answer: HttpResponse) {
  const calls: Call[] = []
  const post = (url: string, headers: Readonly<Record<string, string>>, body: string) => {
    calls.push({ url, headers, body })
    return Promise.resolve(answer)
  }
  return { calls, post }
}

describe('createForwardingWake', () => {
  it('→ sends the forwarder the sealed token and its key id, and nothing else', async () => {
    const net = network({ status: 200, body: '{"outcome":"sent"}' })
    expect(await createForwardingWake('https://f.example', net.post)(SEALED)).toBe('sent')
    expect(net.calls).toEqual([
      {
        url: 'https://f.example/v2/forward',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ keyId: SEALED.keyId, sealed: SEALED.sealed }),
      },
    ])
  })

  it.each([
    ['gone', { status: 200, body: '{"outcome":"gone"}' }, 'gone'],
    ['failed', { status: 200, body: '{"outcome":"failed"}' }, 'failed'],
    ['an outcome it does not know', { status: 200, body: '{"outcome":"queued"}' }, 'failed'],
    ['not JSON', { status: 200, body: '<html>' }, 'failed'],
    ['an error', { status: 404, body: '{"code":"not_found","error":"x"}' }, 'failed'],
    ['a good answer with a bad status', { status: 500, body: '{"outcome":"sent"}' }, 'failed'],
  ] as const)('the forwarder answers %s → %s', async (_case, answer, outcome) => {
    expect(await createForwardingWake('https://f.example', network(answer).post)(SEALED)).toBe(
      outcome,
    )
  })
})

describe('forwarderFromEnvironment', () => {
  const env = {
    FFF_EXPO_ACCESS_TOKEN: 'tok',
    FFF_WAKE_FORWARD_KEY: encodeBase64Url(SEED),
  }
  const ok = () => network({ status: 200, body: JSON.stringify({ data: [{ status: 'ok' }] }) })

  it('an access token and a seed → a forwarder with that seed’s key, and the daily cap', () => {
    const forwarder = forwarderFromEnvironment(env, ok().post)
    const keys = wakeForwarderKeys(SEED)
    expect(forwarder?.current.key).toEqual(keys.key)
    expect([...(forwarder?.keys.keys() ?? [])]).toEqual([keys.key.keyId])
    expect(forwarder?.dailyCap).toBe(20_000)
  })

  it('the seed before it too → both keys open tokens, the current one tags them', () => {
    const forwarder = forwarderFromEnvironment(
      { ...env, FFF_WAKE_FORWARD_KEY_PREVIOUS: ` ${encodeBase64Url(PREVIOUS)}\n` },
      ok().post,
    )
    expect([...(forwarder?.keys.keys() ?? [])]).toEqual([
      wakeForwarderKeys(SEED).key.keyId,
      wakeForwarderKeys(PREVIOUS).key.keyId,
    ])
    expect(forwarder?.current.key).toEqual(wakeForwarderKeys(SEED).key)
  })

  it('a daily cap set → that cap', () => {
    const forwarder = forwarderFromEnvironment(
      { ...env, FFF_WAKE_FORWARD_DAILY_CAP: '5' },
      ok().post,
    )
    expect(forwarder?.dailyCap).toBe(5)
  })

  it('→ wakes through Expo with the access token', async () => {
    const net = ok()
    const forwarder = forwarderFromEnvironment(env, net.post)
    const token = { service: 'expo', token: 'ExpoPushToken[android]', platform: 'android' } as const
    expect(await forwarder?.wake(token)).toBe('sent')
    expect(net.calls[0]?.headers['authorization']).toBe('Bearer tok')
  })

  it('→ due to look whether to tidy at most once an hour', () => {
    const forwarder = forwarderFromEnvironment(env, ok().post)
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 7, 10, minutes))
    expect(forwarder?.dueForTidy(at(0))).toBe(true)
    expect(forwarder?.dueForTidy(at(59))).toBe(false)
    expect(forwarder?.dueForTidy(at(60))).toBe(true)
  })

  it.each([
    ['no access token', { FFF_WAKE_FORWARD_KEY: env.FFF_WAKE_FORWARD_KEY }],
    ['no seed', { FFF_EXPO_ACCESS_TOKEN: 'tok' }],
    ['a blank seed', { ...env, FFF_WAKE_FORWARD_KEY: '  ' }],
    ['a seed of another length', { ...env, FFF_WAKE_FORWARD_KEY: encodeBase64Url(SEED.slice(1)) }],
    ['a seed that is not base64url', { ...env, FFF_WAKE_FORWARD_KEY: '!'.repeat(43) }],
  ])('%s → no forwarder', (_case, given) => {
    expect(forwarderFromEnvironment(given, ok().post)).toBeNull()
  })

  it('a previous seed that does not read → only the current key', () => {
    const forwarder = forwarderFromEnvironment(
      { ...env, FFF_WAKE_FORWARD_KEY_PREVIOUS: 'nope' },
      ok().post,
    )
    expect(forwarder?.keys.size).toBe(1)
  })
})
