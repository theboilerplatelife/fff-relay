import { MAX_TRAIL_CIPHERTEXT_LENGTH } from '@domain/index'
import type { PushToken, TrailRequest } from '@domain/index'
import type { PushSender, WakeOutcome } from './push/sender'
import { createDevice, createGroupWith, createTestRelay, signRoster } from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

/** The pair key every stand-in box here names. */
const KEY_ID = 'k'.repeat(22)

let test: TestRelay
let admin: Device
let bob: Device
let carol: Device
let groupId: string

const exchange = (device: Device, request: TrailRequest, group = groupId) =>
  test.connect(device).trails(group, request)

/** A box of `kind` from one member for each of `to`, as the stand-in "<from>-<kind>-<to>". */
const boxesOf = (from: Device, to: readonly Device[], kind: string) =>
  to.map((d) => ({
    to: d.id,
    keyId: KEY_ID,
    ciphertext: `${from.id.slice(0, 8)}-${kind}-${d.id.slice(0, 8)}`,
  }))

const routeOf = (from: Device, to: readonly Device[]) => boxesOf(from, to, 'route')

/** A location from `from` sealed for each of `to`, as a sync puts it. */
const report = (from: Device, to: readonly Device[]) =>
  test.connect(from).sync(groupId, {
    have: null,
    put: [{ kind: 'location', boxes: boxesOf(from, to, 'location') }],
    drop: [],
  })

const pause = (from: Device) =>
  test.connect(from).sync(groupId, { have: null, put: [], drop: ['location'] })

const stored = async (from: Device) => test.store.get(`trail/${groupId}/${from.id}`)

beforeEach(async () => {
  test = createTestRelay()
  const group = await createGroupWith(test, 2)
  admin = group.admin
  bob = group.members[0] ?? createDevice()
  carol = group.members[1] ?? createDevice()
  groupId = group.groupId
})

describe('relay → routes', () => {
  it('a member sends a route → each member its location is sealed for gets only their box', async () => {
    await report(bob, [admin, carol])
    await exchange(bob, { put: routeOf(bob, [admin, carol]), want: [] })

    const forAdmin = await exchange(admin, { want: [bob.id] })
    expect(forAdmin.trails).toEqual([
      {
        from: bob.id,
        keyId: KEY_ID,
        ciphertext: routeOf(bob, [admin])[0]?.ciphertext,
        writtenAt: test.now().toISOString(),
      },
    ])
    const forCarol = await exchange(carol, { want: [bob.id] })
    expect(forCarol.trails.map((t) => t.ciphertext)).toEqual([routeOf(bob, [carol])[0]?.ciphertext])
  })

  it('a member the latest location is no longer sealed for → no route, whatever is stored', async () => {
    await report(bob, [admin, carol])
    await exchange(bob, { put: routeOf(bob, [admin, carol]), want: [] })
    // Carol may no longer see Bob: his next location leaves her out, before his next route does.
    await report(bob, [admin])

    expect((await exchange(carol, { want: [bob.id] })).trails).toEqual([])
    expect((await exchange(admin, { want: [bob.id] })).trails).toHaveLength(1)
  })

  it('a sender with no location stored → no route', async () => {
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    expect((await exchange(admin, { want: [bob.id] })).trails).toEqual([])
  })

  it('a sender who pauses → the route is removed with the location, and no longer served', async () => {
    await report(bob, [admin])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })

    await pause(bob)

    expect(await stored(bob)).toBeNull()
    expect((await exchange(admin, { want: [bob.id] })).trails).toEqual([])
  })

  it('a member who drops a location they had none of → nobody’s route is touched', async () => {
    await report(bob, [admin])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    await exchange(carol, { put: routeOf(carol, [admin]), want: [] })

    await pause(carol)

    expect(await stored(bob)).not.toBeNull()
    expect(await stored(carol)).not.toBeNull()
  })

  it('a location that expires → the next sync removes the route with it', async () => {
    await report(bob, [admin])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    test.advanceHours(25)

    await test.connect(admin).sync(groupId, { have: null, put: [], drop: [] })

    expect(await stored(bob)).toBeNull()
  })

  it('a route a day old while the location is newer → not served, and removed', async () => {
    await report(bob, [admin])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    test.advanceHours(23)
    await report(bob, [admin])
    test.advanceHours(2)

    expect((await exchange(admin, { want: [bob.id] })).trails).toEqual([])
    expect(await stored(bob)).toBeNull()
  })

  it('a new route → replaces the old; null → removes it; left out → it stays', async () => {
    await report(bob, [admin])
    const one = (ciphertext: string) => [{ to: admin.id, keyId: KEY_ID, ciphertext }]
    await exchange(bob, { put: one('old'), want: [] })
    await exchange(bob, { put: one('new'), want: [] })
    expect((await exchange(admin, { want: [bob.id] })).trails[0]?.ciphertext).toBe('new')

    await exchange(bob, { want: [] })
    expect((await exchange(admin, { want: [bob.id] })).trails).toHaveLength(1)

    await exchange(bob, { put: null, want: [] })
    expect(await stored(bob)).toBeNull()
  })

  it('boxes for the sender or for strangers → not stored', async () => {
    const stranger = createDevice()
    await exchange(bob, { put: routeOf(bob, [admin, bob, stranger]), want: [] })
    const kept = JSON.parse((await stored(bob)) ?? '{}')
    expect(Object.keys(kept.boxes)).toEqual([admin.id])
  })

  it('asking for nobody, for oneself, for a stranger, or for someone with no route → nothing', async () => {
    await report(bob, [admin, bob])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    expect((await exchange(admin, { want: [] })).trails).toEqual([])
    expect((await exchange(bob, { want: [bob.id] })).trails).toEqual([])
    expect((await exchange(admin, { want: [createDevice().id, carol.id] })).trails).toEqual([])
  })

  it('a route asked for → its sender’s location is read without waiting for the route', async () => {
    await report(bob, [admin])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    const { get } = test.store
    let locationRead: () => void = () => undefined
    const asked = new Promise<void>((resolve) => (locationRead = resolve))
    jest.spyOn(test.store, 'get').mockImplementation(async (key) => {
      if (key.startsWith('outbox/')) locationRead()
      // Never answered, were the location read only after it.
      if (key.startsWith('trail/')) await asked
      return get(key)
    })
    expect((await exchange(admin, { want: [bob.id] })).trails).toHaveLength(1)
  })

  it('the same member asked for twice → their route comes once', async () => {
    await report(bob, [admin])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    expect((await exchange(admin, { want: [bob.id, bob.id] })).trails).toHaveLength(1)
  })

  it('routes are not in what a sync returns, and sync answers say routes are kept', async () => {
    await report(bob, [admin])
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    const synced = await test.connect(admin).sync(groupId, { have: null, put: [], drop: [] })
    expect(synced.inbox.map((item) => item.kind)).toEqual(['location'])
    expect(synced.trails).toBe(true)
  })

  it('a device outside the group → refused, and nothing stored', async () => {
    await expect(
      exchange(createDevice(), { put: routeOf(bob, [admin]), want: [bob.id] }),
    ).rejects.toMatchObject({ code: 'not_a_member' })
    expect(await test.store.list('trail/')).toEqual([])
  })

  const box = (ciphertext: string) => ({ to: 'a'.repeat(43), keyId: KEY_ID, ciphertext })
  it.each([
    ['no want', {}],
    ['too many boxes', { put: Array(21).fill(box('route')), want: [] }],
    [
      'a box longer than a route may be',
      { put: [box('a'.repeat(MAX_TRAIL_CIPHERTEXT_LENGTH + 1))], want: [] },
    ],
  ])('%s → bad request', async (_case, body) => {
    const response = await test.raw(
      bob,
      'POST',
      `/v2/groups/${groupId}/trails`,
      JSON.stringify(body),
    )
    expect(response.status).toBe(400)
    expect(await test.store.list('trail/')).toEqual([])
  })

  it('a member removed → their route goes, and they can no longer ask', async () => {
    const group = await createGroupWith(test, 2)
    groupId = group.groupId
    const [kept, removed] = [group.members[0] ?? createDevice(), group.members[1] ?? createDevice()]
    await report(kept, [group.admin, removed])
    await exchange(kept, { put: routeOf(kept, [group.admin, removed]), want: [] })
    await exchange(removed, { put: routeOf(removed, [group.admin]), want: [] })
    // The second invite is the one the second member joined with.
    const without = {
      ...group.roster,
      version: group.roster.version + 1,
      invites: group.roster.invites.slice(0, 1),
    }
    await test.connect(group.admin).replaceRoster(groupId, signRoster(without, group.admin))

    expect(await stored(removed)).toBeNull()
    expect(await stored(kept)).not.toBeNull()
    await expect(exchange(removed, { want: [kept.id] })).rejects.toMatchObject({
      code: 'not_a_member',
    })
  })

  it('the group deleted → every route goes', async () => {
    await exchange(bob, { put: routeOf(bob, [admin]), want: [] })
    await test.connect(admin).deleteGroup(groupId)
    expect(await test.store.list('trail/')).toEqual([])
  })
})

describe('relay → routes and wake-ups', () => {
  /** A sender that records each push token it is asked to wake. */
  function recorder(): PushSender & { readonly woken: PushToken[] } {
    const woken: PushToken[] = []
    return {
      services: ['expo'],
      woken,
      wake: async (token: PushToken): Promise<WakeOutcome> => {
        woken.push(token)
        return 'sent'
      },
    }
  }

  it('a route sent → wakes nobody, and does not count as a location the phone reported', async () => {
    const push = recorder()
    test = createTestRelay(5, push)
    const group = await createGroupWith(test, 1)
    const member = group.members[0] ?? createDevice()
    groupId = group.groupId
    const token: PushToken = {
      service: 'expo',
      token: 'ExponentPushToken[iphone-of-a-member]',
      platform: 'ios',
    }
    const body = JSON.stringify({ token })
    expect((await test.raw(member, 'PUT', `/v2/groups/${groupId}/push`, body)).status).toBe(200)

    await exchange(member, { put: routeOf(member, [group.admin]), want: [] })
    expect(push.woken).toEqual([])

    // Its phone put a route, and no location: it is woken when the owner reports one.
    await report(group.admin, [member])
    expect(push.woken).toEqual([token])
  })
})
