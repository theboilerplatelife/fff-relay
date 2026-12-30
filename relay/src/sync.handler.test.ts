import { MAX_CIPHERTEXT_LENGTH, MAX_SETTINGS_CIPHERTEXT_LENGTH } from '@domain/index'
import { RelayRequestError } from '@infrastructure/relay/relay.error'
import { createDevice, createGroupWith, createTestRelay, KEY_ID } from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

let test: TestRelay
let admin: Device
let bob: Device
let carol: Device
let groupId: string

const nothing = { have: null, put: [], drop: [] }
const put = (kind: 'location' | 'profile' | 'geofences', boxes: Record<string, string>) => ({
  have: null,
  put: [
    {
      kind,
      boxes: Object.entries(boxes).map(([to, ciphertext]) => ({ to, keyId: KEY_ID, ciphertext })),
    },
  ],
  drop: [],
})

beforeEach(async () => {
  test = createTestRelay()
  const group = await createGroupWith(test, 2)
  admin = group.admin
  bob = group.members[0] ?? createDevice()
  carol = group.members[1] ?? createDevice()
  groupId = group.groupId
})

describe('relay → sync', () => {
  it('device outside the group → refused', async () => {
    const outsider = test.connect(createDevice()).sync(groupId, nothing)
    await expect(outsider).rejects.toMatchObject({ code: 'not_a_member' })
    await expect(outsider).rejects.toBeInstanceOf(RelayRequestError)
  })

  it('malformed request → bad request', async () => {
    const response = await test.raw(admin, 'POST', `/v2/groups/${groupId}/sync`, '{"put":1}')
    expect(response.status).toBe(400)
  })

  it('published box → delivered only to its recipient', async () => {
    await test.connect(admin).sync(groupId, put('location', { [bob.id]: 'forBob' }))

    const bobInbox = (await test.connect(bob).sync(groupId, nothing)).inbox
    const carolInbox = (await test.connect(carol).sync(groupId, nothing)).inbox

    expect(bobInbox).toEqual([
      {
        kind: 'location',
        from: admin.id,
        keyId: KEY_ID,
        ciphertext: 'forBob',
        writtenAt: test.now().toISOString(),
      },
    ])
    expect(carolInbox).toEqual([])
  })

  it('sender → does not receive their own boxes unless addressed to themselves', async () => {
    const boxes = { [bob.id]: 'forBob', [admin.id]: 'forMe' }
    const response = await test.connect(admin).sync(groupId, put('geofences', boxes))
    expect(response.inbox.map((item) => item.ciphertext)).toEqual(['forMe'])
  })

  it('a box the phone says it holds, just as it is kept → named, not sent; else sent', async () => {
    await test.connect(admin).sync(groupId, put('profile', { [bob.id]: 'name' }))
    const [box] = (await test.connect(bob).sync(groupId, nothing)).inbox
    const held = { from: admin.id, kind: 'profile' as const, mark: 'name' }
    const holding = (...boxes: (typeof held)[]) =>
      test.connect(bob).sync(groupId, { ...nothing, held: boxes })

    const same = await holding(held)
    expect(same.inbox).toEqual([])
    expect(same.unchanged).toEqual([{ from: admin.id, kind: 'profile' }])

    const others = [
      { ...held, from: carol.id },
      { ...held, mark: 'an older name' },
    ]
    for (const other of others) {
      const answer = await holding(other)
      expect(answer.inbox).toEqual([box])
      expect(answer).not.toHaveProperty('unchanged')
    }
  })

  it('a paused phone, its location already gone → nothing is written', async () => {
    const paused = { ...nothing, drop: ['location' as const] }
    await test.connect(admin).sync(groupId, put('location', { [bob.id]: 'here' }))
    await test.connect(admin).sync(groupId, paused)
    expect((await test.connect(bob).sync(groupId, nothing)).inbox).toEqual([])

    const writes = [jest.spyOn(test.store, 'set'), jest.spyOn(test.store, 'delete')]
    await test.connect(admin).sync(groupId, paused)
    for (const write of writes) expect(write).not.toHaveBeenCalled()
  })

  it('box addressed to a non-member → not stored', async () => {
    const outsider = createDevice()
    await test.connect(admin).sync(groupId, put('profile', { [outsider.id]: 'x', [bob.id]: 'y' }))
    const stored = await test.store.get(`outbox/${groupId}/${admin.id}`)
    expect(stored).not.toContain(outsider.id)
    expect(stored).toContain(bob.id)
  })

  it('publishing again → replaces the previous boxes of that kind only', async () => {
    const relay = test.connect(admin)
    await relay.sync(groupId, put('location', { [bob.id]: 'old', [carol.id]: 'old' }))
    await relay.sync(groupId, put('profile', { [bob.id]: 'name' }))
    await relay.sync(groupId, put('location', { [bob.id]: 'new' }))

    const bobInbox = (await test.connect(bob).sync(groupId, nothing)).inbox
    const carolInbox = (await test.connect(carol).sync(groupId, nothing)).inbox

    expect(bobInbox.map((item) => item.ciphertext).sort()).toEqual(['name', 'new'])
    expect(carolInbox).toEqual([])
  })

  it('drop → removes that kind, and the stored record once empty', async () => {
    const relay = test.connect(admin)
    await relay.sync(groupId, put('location', { [bob.id]: 'here' }))
    await relay.sync(groupId, { have: null, put: [], drop: ['location'] })

    expect((await test.connect(bob).sync(groupId, nothing)).inbox).toEqual([])
    expect(await test.store.get(`outbox/${groupId}/${admin.id}`)).toBeNull()
  })

  it('location → expires after 24 hours and is deleted on the next sync', async () => {
    await test.connect(admin).sync(groupId, put('location', { [bob.id]: 'here' }))
    await test.connect(admin).sync(groupId, put('profile', { [bob.id]: 'name' }))

    test.advanceHours(23)
    expect((await test.connect(bob).sync(groupId, nothing)).inbox).toHaveLength(2)

    test.advanceHours(2)
    const inbox = (await test.connect(bob).sync(groupId, nothing)).inbox
    expect(inbox.map((item) => item.kind)).toEqual(['profile'])
    expect(await test.store.get(`outbox/${groupId}/${admin.id}`)).not.toContain('here')
  })

  it('a new location put while another member’s sync removes the expired one → the new one stays, and their route', async () => {
    await test.connect(admin).sync(groupId, put('location', { [bob.id]: 'old' }))
    const route = `trail/${groupId}/${admin.id}`
    const boxes = [{ to: bob.id, keyId: KEY_ID, ciphertext: 'route' }]
    test.advanceHours(25)
    // As Bob's sync is about to write the outbox back without it, Ada's phone puts another.
    const { setIfUnchanged } = test.store
    test.store.setIfUnchanged = async (key, value, mark) => {
      if (key === `outbox/${groupId}/${admin.id}`) {
        test.store.setIfUnchanged = setIfUnchanged
        await test.connect(admin).sync(groupId, put('location', { [bob.id]: 'new' }))
        await test.connect(admin).trails(groupId, { put: boxes, want: [] })
      }
      return setIfUnchanged(key, value, mark)
    }

    await test.connect(bob).sync(groupId, nothing)

    const { inbox } = await test.connect(bob).sync(groupId, nothing)
    expect(inbox.map((item) => item.ciphertext)).toEqual(['new'])
    expect(await test.store.get(route)).toContain('route')
  })

  it('settings from the owner, as long as settings may be → stored and delivered', async () => {
    const long = 'A'.repeat(MAX_SETTINGS_CIPHERTEXT_LENGTH)
    await test.connect(admin).sync(groupId, put('geofences', { [bob.id]: long }))

    const { inbox } = await test.connect(bob).sync(groupId, nothing)
    expect(inbox).toMatchObject([{ kind: 'geofences', from: admin.id, ciphertext: long }])
  })

  it('settings longer than that, or a location or a profile longer than any other box may be → bad request, nothing stored', async () => {
    const tooLong = 'A'.repeat(MAX_SETTINGS_CIPHERTEXT_LENGTH + 1)
    const long = 'A'.repeat(MAX_CIPHERTEXT_LENGTH + 1)
    const relay = test.connect(admin)
    await expect(
      relay.sync(groupId, put('geofences', { [bob.id]: tooLong })),
    ).rejects.toMatchObject({ code: 'bad_request' })
    for (const kind of ['location', 'profile'] as const) {
      await expect(relay.sync(groupId, put(kind, { [bob.id]: long }))).rejects.toMatchObject({
        code: 'bad_request',
      })
    }
    expect((await test.connect(bob).sync(groupId, nothing)).inbox).toEqual([])
    expect(await test.store.list(`outbox/${groupId}/`)).toHaveLength(0)
  })

  it('settings from a member who does not run the group → not kept, and the rest of what they sent is', async () => {
    const both = {
      have: null,
      put: [
        {
          kind: 'geofences' as const,
          boxes: [{ to: carol.id, keyId: KEY_ID, ciphertext: 'settings' }],
        },
        {
          kind: 'profile' as const,
          boxes: [{ to: carol.id, keyId: KEY_ID, ciphertext: 'profile' }],
        },
      ],
      drop: [],
    }
    // Answered as any sync: a phone that ran the group until a moment ago learns from it that
    // it does so no longer.
    const answer = await test.connect(bob).sync(groupId, both)
    expect(answer.have).toBeTruthy()

    const { inbox } = await test.connect(carol).sync(groupId, nothing)
    expect(inbox.map((item) => item.kind)).toEqual(['profile'])
  })

  it('caller already has the current group state → it is not sent again', async () => {
    const first = await test.connect(bob).sync(groupId, nothing)
    expect(first.group).not.toBeNull()

    const second = await test.connect(bob).sync(groupId, { ...nothing, have: first.have })
    expect(second).toMatchObject({ have: first.have, group: null })
  })
})
