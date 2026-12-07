import type { PushToken } from '@domain/index'
import { pushSenderFromEnvironment } from './config'
import { createExpoWake, wakeMessage } from './expo'
import { withDeadline } from './sender'
import type { HttpResponse } from './sender'

const IOS: PushToken = { service: 'expo', token: 'ExponentPushToken[iphone]', platform: 'ios' }
const ANDROID: PushToken = { service: 'expo', token: 'ExpoPushToken[android]', platform: 'android' }

interface Call {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

const ticket = (value: object) => ({ status: 200, body: JSON.stringify({ data: [value] }) })

/** A network that records each POST and answers from `answers`, in order, then with a good ticket. */
function network(...answers: HttpResponse[]) {
  const calls: Call[] = []
  const post = (url: string, headers: Readonly<Record<string, string>>, body: string) => {
    calls.push({ url, headers, body })
    return Promise.resolve(answers.shift() ?? ticket({ status: 'ok', id: 'receipt' }))
  }
  return { calls, post }
}

describe('Expo wake-up', () => {
  it('an iPhone → a background notification at normal priority, carrying only "wake"', async () => {
    const net = network()
    expect(await createExpoWake('secret', net.post)(IOS)).toBe('sent')

    const [call] = net.calls
    expect(call?.url).toBe('https://exp.host/--/api/v2/push/send')
    expect(call?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: 'Bearer secret',
    })
    expect(JSON.parse(call?.body ?? '')).toEqual([
      {
        to: IOS.token,
        data: { wake: '1' },
        ttl: 900,
        _contentAvailable: true,
        priority: 'normal',
      },
    ])
  })

  it('an Android phone → a high-priority data message, carrying only "wake"', () => {
    expect(wakeMessage(ANDROID)).toEqual({
      to: ANDROID.token,
      data: { wake: '1' },
      ttl: 900,
      priority: 'high',
    })
  })

  it('no wake-up has anything that would show: no title, body, sound or badge', () => {
    for (const token of [IOS, ANDROID]) {
      expect(Object.keys(wakeMessage(token))).not.toEqual(
        expect.arrayContaining(['title', 'subtitle', 'body', 'sound', 'badge']),
      )
    }
  })

  it.each([
    [
      'a ticket saying the phone is gone',
      ticket({ status: 'error', details: { error: 'DeviceNotRegistered' } }),
      'gone',
    ],
    [
      'a ticket with another error',
      ticket({ status: 'error', details: { error: 'MessageRateExceeded' } }),
      'failed',
    ],
    ['a ticket with no details', ticket({ status: 'error', message: 'x' }), 'failed'],
    [
      'a refused access token',
      { status: 401, body: '{"errors":[{"code":"UNAUTHORIZED"}]}' },
      'failed',
    ],
    ['not JSON', { status: 200, body: '<html>' }, 'failed'],
    ['no ticket', { status: 200, body: '{"data":[]}' }, 'failed'],
    ['a server error', { status: 500, body: '' }, 'failed'],
  ] as const)('Expo answers with %s → %s', async (_case, answer, outcome) => {
    expect(await createExpoWake('secret', network(answer).post)(ANDROID)).toBe(outcome)
  })
})

describe('withDeadline', () => {
  it('a wake-up that never answers → failed once the deadline passes', async () => {
    const wake = withDeadline(() => new Promise(() => undefined), 10)
    await expect(wake(IOS)).resolves.toBe('failed')
  })

  it('a wake-up that throws, as a network error would → failed, not thrown', async () => {
    const wake = withDeadline(() => Promise.reject(new Error('ECONNRESET')))
    await expect(wake(IOS)).resolves.toBe('failed')
  })

  it('an answer in time → passed through', async () => {
    await expect(withDeadline(() => Promise.resolve('gone' as const))(IOS)).resolves.toBe('gone')
  })
})

describe('pushSenderFromEnvironment', () => {
  it.each([
    ['nothing set', {}],
    ['an empty access token', { FFF_EXPO_ACCESS_TOKEN: '  ' }],
  ])('%s → no sender', (_case, env) => {
    expect(pushSenderFromEnvironment(env, network().post)).toBeNull()
  })

  it('an access token → Expo offered, and sent with the token', async () => {
    const net = network()
    const sender = pushSenderFromEnvironment({ FFF_EXPO_ACCESS_TOKEN: ' tok \n' }, net.post)
    expect(sender?.services).toEqual(['expo'])
    expect(await sender?.wake(IOS)).toBe('sent')
    expect(net.calls[0]?.headers['authorization']).toBe('Bearer tok')
  })
})
