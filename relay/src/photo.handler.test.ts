import type { PhotoRequest } from '@domain/index'
import { createDevice, createGroupWith, createTestRelay, signRoster } from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

/** The pair key every stand-in box here names. */
const KEY_ID = 'k'.repeat(22)

let test: TestRelay
let admin: Device
let bob: Device
let carol: Device
let groupId: string

const exchange = (device: Device, request: PhotoRequest, group = groupId) =>
  test.connect(device).photos(group, request)

/** A photo sealed for each of `to`, as the stand-in ciphertext "<from>-for-<to>". */
const photoOf = (from: Device, to: readonly Device[]) =>
  to.map((d) => ({
    to: d.id,
    keyId: KEY_ID,
    ciphertext: `${from.id.slice(0, 8)}-for-${d.id.slice(0, 8)}`,
  }))

beforeEach(async () => {
  test = createTestRelay()
  const group = await createGroupWith(test, 2)
  admin = group.admin
  bob = group.members[0] ?? createDevice()
  carol = group.members[1] ?? createDevice()
  groupId = group.groupId
})

describe('relay → photos', () => {
  it('a member sends a photo → each member asking gets only the box sealed for them', async () => {
    await exchange(bob, { put: photoOf(bob, [admin, carol]), want: [] })

    const forAdmin = await exchange(admin, { want: [bob.id] })
    expect(forAdmin.photos).toEqual([
      {
        from: bob.id,
        keyId: KEY_ID,
        ciphertext: photoOf(bob, [admin])[0]?.ciphertext,
        writtenAt: test.now().toISOString(),
      },
    ])
    const forCarol = await exchange(carol, { want: [bob.id] })
    expect(forCarol.photos.map((p) => p.ciphertext)).toEqual([photoOf(bob, [carol])[0]?.ciphertext])
  })

  it('photos are not in what a sync returns', async () => {
    await exchange(bob, { put: photoOf(bob, [admin]), want: [] })
    const synced = await test.connect(admin).sync(groupId, { have: null, put: [], drop: [] })
    expect(synced.inbox).toEqual([])
  })

  it('asking for nobody, for oneself, for a stranger, or for someone with no photo → nothing', async () => {
    await exchange(bob, { put: photoOf(bob, [admin, bob]), want: [] })
    expect((await exchange(admin, { want: [] })).photos).toEqual([])
    expect((await exchange(bob, { want: [bob.id] })).photos).toEqual([])
    expect((await exchange(admin, { want: [createDevice().id, carol.id] })).photos).toEqual([])
  })

  it('the same member asked for twice → their photo comes once', async () => {
    await exchange(bob, { put: photoOf(bob, [admin]), want: [] })
    expect((await exchange(admin, { want: [bob.id, bob.id] })).photos).toHaveLength(1)
  })

  it('boxes for the sender or for strangers → not stored', async () => {
    const stranger = createDevice()
    await exchange(bob, { put: photoOf(bob, [admin, bob, stranger]), want: [] })
    const stored = JSON.parse((await test.store.get(`photo/${groupId}/${bob.id}`)) ?? '{}')
    expect(Object.keys(stored.boxes)).toEqual([admin.id])
  })

  it('a new photo → replaces the old; null → removes it; left out → it stays', async () => {
    await exchange(bob, { put: [{ to: admin.id, keyId: KEY_ID, ciphertext: 'old' }], want: [] })
    await exchange(bob, { put: [{ to: admin.id, keyId: KEY_ID, ciphertext: 'new' }], want: [] })
    expect((await exchange(admin, { want: [bob.id] })).photos[0]?.ciphertext).toBe('new')

    await exchange(bob, { want: [] })
    expect((await exchange(admin, { want: [bob.id] })).photos).toHaveLength(1)

    await exchange(bob, { put: null, want: [] })
    expect((await exchange(admin, { want: [bob.id] })).photos).toEqual([])
    expect(await test.store.list('photo/')).toEqual([])
  })

  it('a stored photo that no longer reads → treated as none', async () => {
    await test.store.set(`photo/${groupId}/${bob.id}`, 'not json')
    expect((await exchange(admin, { want: [bob.id] })).photos).toEqual([])
    await test.store.set(`photo/${groupId}/${bob.id}`, '{"boxes":7}')
    expect((await exchange(admin, { want: [bob.id] })).photos).toEqual([])
  })

  it('a device outside the group → refused', async () => {
    await expect(exchange(createDevice(), { want: [] })).rejects.toMatchObject({
      code: 'not_a_member',
    })
  })

  it('a malformed request → bad request', async () => {
    const response = await test.raw(bob, 'POST', `/v2/groups/${groupId}/photos`, '{"want":1}')
    expect(response.status).toBe(400)
  })

  it('a member removed from the roster, or a deleted group → their photo is deleted', async () => {
    const group = await createGroupWith(test, 1)
    const member = group.members[0] ?? createDevice()
    await exchange(member, { put: photoOf(member, [group.admin]), want: [] }, group.groupId)
    await exchange(group.admin, { put: photoOf(group.admin, [member]), want: [] }, group.groupId)
    const without = { ...group.roster, version: group.roster.version + 1, invites: [] }
    await test.connect(group.admin).replaceRoster(group.groupId, signRoster(without, group.admin))
    expect(await test.store.list(`photo/${group.groupId}/`)).toEqual([
      `photo/${group.groupId}/${group.admin.id}`,
    ])

    await test.connect(group.admin).deleteGroup(group.groupId)
    expect(await test.store.list(`photo/${group.groupId}/`)).toEqual([])
  })
})
