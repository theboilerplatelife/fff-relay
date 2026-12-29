import type { PushToken } from '@domain/index'
import type { PushSender, WakeOutcome } from './push/sender'
import { createDevice, createGroupWith, createTestRelay, signRoster } from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

/** The pair key every stand-in box here names. */
const KEY_ID = 'k'.repeat(22)

const APNS: PushToken = {
  service: 'expo',
  token: 'ExponentPushToken[iphone-of-a-member]',
  platform: 'ios',
}
const FCM: PushToken = {
  service: 'expo',
  token: 'ExpoPushToken[android_of_a_member]',
  platform: 'android',
}

/** A sender that records each wake-up and answers with whatever `outcome` holds. */
function fakeSender(services: PushSender['services'] = ['expo']) {
  const woken: PushToken[] = []
  const sender = {
    services,
    outcome: 'sent' as WakeOutcome,
    /** Runs while a wake-up is on its way, before the push service answers. */
    during: null as (() => Promise<unknown>) | null,
    woken,
    async wake(token: PushToken) {
      woken.push(token)
      await sender.during?.()
      return sender.outcome
    },
  }
  return sender
}

let test: TestRelay
let push: ReturnType<typeof fakeSender>
let admin: Device
let bob: Device
let carol: Device
let groupId: string

const register = (device: Device, token: PushToken | null, group = groupId) =>
  test.raw(device, 'PUT', `/v2/groups/${group}/push`, JSON.stringify({ token }))

const report = (from: Device, to: readonly Device[], kind = 'location' as const) =>
  test.connect(from).sync(groupId, {
    have: null,
    put: [{ kind, boxes: to.map((d) => ({ to: d.id, keyId: KEY_ID, ciphertext: `for-${d.id}` })) }],
    drop: [],
  })

/** The same, as the phone's background location task sends it: it says that it is a report. */
const background = (from: Device, to: readonly Device[], kind = 'location' as const) =>
  test.connect(from).sync(groupId, {
    have: null,
    put: [{ kind, boxes: to.map((d) => ({ to: d.id, keyId: KEY_ID, ciphertext: `for-${d.id}` })) }],
    drop: [],
    reporting: true,
  })

beforeEach(async () => {
  push = fakeSender()
  test = createTestRelay(5, push)
  const group = await createGroupWith(test, 2)
  admin = group.admin
  bob = group.members[0] ?? createDevice()
  carol = group.members[1] ?? createDevice()
  groupId = group.groupId
})

describe('relay → push tokens', () => {
  it('a member sets a token, then clears it → stored, then gone', async () => {
    expect((await register(bob, APNS)).status).toBe(200)
    expect(JSON.parse((await test.store.get(`push/${groupId}/${bob.id}`)) ?? '')).toEqual({
      token: APNS,
      wokenAt: null,
    })

    expect((await register(bob, null)).status).toBe(200)
    expect(await test.store.list('push/')).toEqual([])
  })

  it('a device outside the group → refused, and nothing stored', async () => {
    const response = await register(createDevice(), APNS)
    expect(response.status).toBe(403)
    expect(JSON.parse(response.body)).toMatchObject({ code: 'not_a_member' })
    expect(await test.store.list('push/')).toEqual([])
  })

  it.each([
    ['no token field', {}],
    ['a bare device token', { token: { ...APNS, token: 'a'.repeat(64) } }],
    ['a token with no platform', { token: { service: 'expo', token: APNS.token } }],
    ['a token with a quote after it', { token: { ...FCM, token: `${FCM.token}"` } }],
    ['an unknown service', { token: { ...APNS, service: 'pager' } }],
  ])('%s → bad request', async (_case, body) => {
    const response = await test.raw(bob, 'PUT', `/v2/groups/${groupId}/push`, JSON.stringify(body))
    expect(response.status).toBe(400)
  })

  it('a sender offering no service → tokens refused, and no wake-ups offered', async () => {
    push = fakeSender([])
    test = createTestRelay(5, push)
    const group = await createGroupWith(test, 1)
    const member = group.members[0] ?? createDevice()
    const response = await register(member, FCM, group.groupId)
    expect(response.status).toBe(400)
    expect(JSON.parse(response.body)).toMatchObject({ error: /cannot wake/ })
    const synced = await test.connect(member).sync(group.groupId, { have: null, put: [], drop: [] })
    expect(synced).not.toHaveProperty('push')
  })

  it('a relay with no credentials at all → refuses tokens and does not offer wake-ups', async () => {
    test = createTestRelay(5, null)
    const group = await createGroupWith(test, 1)
    const member = group.members[0] ?? createDevice()
    expect((await register(member, APNS, group.groupId)).status).toBe(400)
    const synced = await test.connect(member).sync(group.groupId, { have: null, put: [], drop: [] })
    expect(synced).not.toHaveProperty('push')
  })

  it('a token sealed for the forwarder, on a relay that holds push access → refused', async () => {
    const sealed = { service: 'forwarded', keyId: 'k'.repeat(22), sealed: 'A'.repeat(1547) }
    const response = await test.raw(
      bob,
      'PUT',
      `/v2/groups/${groupId}/push`,
      JSON.stringify({ token: sealed }),
    )
    expect(response.status).toBe(400)
    expect(JSON.parse(response.body)).toMatchObject({ error: /cannot wake/ })
    expect(await test.store.list('push/')).toEqual([])
  })

  it('sync → tells the phone which push services this relay can wake it through', async () => {
    const synced = await test.connect(bob).sync(groupId, { have: null, put: [], drop: [] })
    expect(synced.push).toEqual(['expo'])
  })

  it('a member removed from the roster, or a deleted group → their token is forgotten', async () => {
    const group = await createGroupWith(test, 1)
    const member = group.members[0] ?? createDevice()
    await register(member, APNS, group.groupId)
    await register(group.admin, FCM, group.groupId)
    const without = { ...group.roster, version: group.roster.version + 1, invites: [] }
    await test.connect(group.admin).replaceRoster(group.groupId, signRoster(without, group.admin))
    expect(await test.store.list(`push/${group.groupId}/`)).toEqual([
      `push/${group.groupId}/${group.admin.id}`,
    ])

    await test.connect(group.admin).deleteGroup(group.groupId)
    expect(await test.store.list(`push/${group.groupId}/`)).toEqual([])
  })
})

describe('relay → wake-ups', () => {
  it('a new location → wakes the members it was sealed for who asked, never the sender', async () => {
    await register(admin, APNS)
    await register(bob, FCM)
    await register(carol, { ...APNS, token: 'ExponentPushToken[carols-phone]' })

    await report(admin, [bob, admin])

    expect(push.woken).toEqual([FCM])
  })

  it('anything but a location → wakes nobody', async () => {
    await register(bob, FCM)
    await report(admin, [bob], 'profile' as 'location')
    expect(push.woken).toEqual([])
  })

  it('reports close together → one wake-up per phone until the interval has passed', async () => {
    await register(bob, FCM)

    // The interval is a minute: half of one is too soon, and the second half makes it up.
    await report(admin, [bob])
    test.advanceMinutes(0.5)
    await report(carol, [bob])
    expect(push.woken).toHaveLength(1)

    test.advanceMinutes(0.5)
    await report(carol, [bob])
    expect(push.woken).toHaveLength(2)
  })

  it('a member whose phone reported from the background lately → left asleep, it is syncing as it is', async () => {
    await register(bob, FCM)
    await background(bob, [admin])

    // Two report intervals: a phone reporting once a minute is always inside them.
    test.advanceMinutes(1)
    await report(admin, [bob])
    test.advanceMinutes(0.9)
    await report(admin, [bob])
    expect(push.woken).toEqual([])
  })

  it('a member who put a location with the app open, or when woken → woken: nothing shows their phone will sync again unasked', async () => {
    await register(bob, FCM)
    await report(bob, [admin])

    test.advanceMinutes(0.5)
    await report(admin, [bob])
    expect(push.woken).toEqual([FCM])
  })

  it('a phone reporting from the background that also puts a location with the app open → still left asleep', async () => {
    await register(bob, FCM)
    await background(bob, [admin])
    test.advanceMinutes(0.5)
    await report(bob, [admin])

    await report(admin, [bob])
    expect(push.woken).toEqual([])
    expect(JSON.parse((await test.store.get(`outbox/${groupId}/${bob.id}`)) ?? '{}')).toMatchObject(
      {
        location: {
          reportedAt: new Date(Date.parse(test.now().toISOString()) - 30_000).toISOString(),
        },
      },
    )
  })

  it('a background report, then only locations put with the app open → when it reported is not kept past the two minutes it matters for', async () => {
    await background(bob, [admin])
    const stored = async () =>
      JSON.parse((await test.store.get(`outbox/${groupId}/${bob.id}`)) ?? '{}').location

    test.advanceMinutes(1)
    await report(bob, [admin])
    expect(await stored()).toHaveProperty('reportedAt')

    test.advanceMinutes(2)
    await report(bob, [admin])
    expect(await stored()).not.toHaveProperty('reportedAt')
  })

  it('a member whose background reports stopped → woken from the first report after two intervals', async () => {
    await register(bob, FCM)
    await background(bob, [admin])

    test.advanceMinutes(2)
    await report(admin, [bob])
    expect(push.woken).toEqual([FCM])
  })

  it('a member who dropped their location, as when paused → woken, and when they reported is forgotten', async () => {
    await register(bob, FCM)
    await background(bob, [admin])
    await test.connect(bob).sync(groupId, { have: null, put: [], drop: ['location'] })
    await report(bob, [admin])

    await report(admin, [bob])
    expect(push.woken).toEqual([FCM])
  })

  it('a sync that says it reports but puts only a name → noted with nothing, and the member is woken', async () => {
    await register(bob, FCM)
    await background(bob, [admin], 'profile' as 'location')

    await report(admin, [bob])
    expect(push.woken).toEqual([FCM])
    expect(await test.store.get(`outbox/${groupId}/${bob.id}`)).not.toContain('reportedAt')
  })

  it('a report dated after now, from a host whose clock went back → does not keep the phone asleep', async () => {
    await register(bob, FCM)
    await background(bob, [admin])

    test.advanceMinutes(-5)
    await report(admin, [bob])
    expect(push.woken).toEqual([FCM])
  })

  it('setting the same token again → does not reset the interval', async () => {
    await register(bob, FCM)
    await report(admin, [bob])
    await register(bob, FCM)
    await report(admin, [bob])
    expect(push.woken).toHaveLength(1)
  })

  it('a token the push service says is gone → forgotten', async () => {
    await register(bob, FCM)
    push.outcome = 'gone'
    await report(admin, [bob])
    expect(await test.store.list('push/')).toEqual([])
  })

  it('a wake-up that fails → tried again on the next report', async () => {
    await register(bob, FCM)
    push.outcome = 'failed'
    await report(admin, [bob])
    push.outcome = 'sent'
    await report(admin, [bob])
    expect(push.woken).toHaveLength(2)
  })

  it('a host that can finish work later → the sync answers without waiting for the wake-ups', async () => {
    const deferred: Promise<unknown>[] = []
    let release: () => void = () => undefined
    push = fakeSender()
    push.during = () => new Promise<void>((resolve) => (release = resolve))
    test = createTestRelay(5, push, (work) => deferred.push(work))
    const group = await createGroupWith(test, 1)
    const member = group.members[0] ?? createDevice()
    await register(member, FCM, group.groupId)

    const put = [
      { kind: 'location' as const, boxes: [{ to: member.id, keyId: KEY_ID, ciphertext: 'x' }] },
    ]
    await test.connect(group.admin).sync(group.groupId, { have: null, put, drop: [] })

    expect(deferred).toHaveLength(1)
    release()
    await Promise.all(deferred)
    expect(push.woken).toEqual([FCM])
  })

  it('a new location → reads only its readers’ push records, and lists none', async () => {
    await register(bob, FCM)
    const get = jest.spyOn(test.store, 'get')
    const list = jest.spyOn(test.store, 'list')
    await report(admin, [bob])
    const read = get.mock.calls.map(([key]) => key).filter((key) => key.startsWith('push/'))
    expect(read).toEqual([`push/${groupId}/${bob.id}`])
    expect(list).not.toHaveBeenCalled()
    expect(push.woken).toEqual([FCM])
  })

  it('storage failing while waking → the sync still succeeds, its boxes stored', async () => {
    await register(bob, FCM)
    const { get } = test.store
    jest.spyOn(test.store, 'get').mockImplementation(async (key) => {
      if (key.startsWith('push/')) throw new Error('storage unavailable')
      return get(key)
    })
    await expect(report(admin, [bob])).resolves.toMatchObject({ inbox: [] })
    expect(await test.store.get(`outbox/${groupId}/${admin.id}`)).toContain(bob.id)
    expect(push.woken).toEqual([])
  })

  it('a report while a wake-up is on its way → does not wake the same phone again', async () => {
    await register(bob, FCM)
    push.during = async () => {
      push.during = null
      await report(carol, [bob])
    }
    await report(admin, [bob])
    expect(push.woken).toEqual([FCM])
  })

  it.each([['gone'], ['failed'], ['sent']] as const)(
    'the token cleared while a wake-up is on its way, which comes back %s → it stays cleared',
    async (outcome) => {
      await register(bob, FCM)
      push.outcome = outcome
      push.during = () => register(bob, null)
      await report(admin, [bob])
      expect(await test.store.list('push/')).toEqual([])
    },
  )

  it('the group deleted while a wake-up is on its way → nothing of it comes back', async () => {
    await register(bob, FCM)
    push.outcome = 'failed'
    push.during = () => test.connect(admin).deleteGroup(groupId)
    await report(admin, [bob])
    expect(await test.store.list('push/')).toEqual([])
  })

  it('a new token set while a failing wake-up is on its way → the new one is kept as it is', async () => {
    const replacement: PushToken = { ...FCM, token: 'ExpoPushToken[a_new_token]' }
    await register(bob, FCM)
    push.outcome = 'gone'
    push.during = () => register(bob, replacement)
    await report(admin, [bob])
    const kept: unknown = JSON.parse((await test.store.get(`push/${groupId}/${bob.id}`)) ?? '')
    expect(kept).toEqual({ token: replacement, wokenAt: test.now().toISOString() })
  })

  it('a stored token that no longer reads → skipped, and the sync still succeeds', async () => {
    await test.store.set(`push/${groupId}/${bob.id}`, '{"token":')
    await test.store.set(`push/${groupId}/${carol.id}`, '{"token":{"platform":"pager"}}')
    await expect(report(admin, [bob, carol])).resolves.toMatchObject({ inbox: [] })
    expect(push.woken).toEqual([])
  })
})
