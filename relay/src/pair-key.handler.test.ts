import { MAX_PAIR_KEY_CIPHERTEXT_LENGTH } from '@domain/index'
import type { PairKeyRequest } from '@domain/index'
import { createDevice, createGroupWith, createTestRelay, signRoster } from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

let test: TestRelay
let admin: Device
let bob: Device
let carol: Device
let groupId: string

const exchange = (device: Device, request: Partial<PairKeyRequest>, group = groupId) =>
  test.connect(device).pairKeys(group, { put: [], want: [], ...request })

const K1 = '1'.repeat(22)
const K2 = '2'.repeat(22)
const K3 = '3'.repeat(22)
/** A pair key from one member to another, as the stand-in ciphertext "<key>-for-<to>". */
const keyFor = (to: Device, keyId = K1) => ({
  to: to.id,
  keyId,
  ciphertext: `${keyId.slice(0, 1)}for${to.id.slice(0, 8).replace(/[^A-Za-z0-9]/g, 'x')}`,
})
const asked = (from: Device, keyId = K1) => ({ from: from.id, keyId })

beforeEach(async () => {
  test = createTestRelay()
  const group = await createGroupWith(test, 2)
  admin = group.admin
  bob = group.members[0] ?? createDevice()
  carol = group.members[1] ?? createDevice()
  groupId = group.groupId
})

describe('relay → pair keys', () => {
  it('a member sends one to each other member → each gets only the one sealed for them', async () => {
    await exchange(bob, { put: [keyFor(admin), keyFor(carol)] })

    const forAdmin = await exchange(admin, { want: [asked(bob)] })
    const { ciphertext } = keyFor(admin)
    const writtenAt = test.now().toISOString()
    expect(forAdmin.pairKeys).toEqual([{ from: bob.id, keyId: K1, ciphertext, writtenAt }])
    const forCarol = await exchange(carol, { want: [asked(bob)] })
    expect(forCarol.pairKeys.map((k) => k.ciphertext)).toEqual([keyFor(carol).ciphertext])
  })

  it('pair keys are not in what a sync returns', async () => {
    await exchange(bob, { put: [keyFor(admin)] })
    const synced = await test.connect(admin).sync(groupId, { have: null, put: [], drop: [] })
    expect(synced.inbox).toEqual([])
  })

  it('a key renewed → the one before is still handed over; the one before that is not', async () => {
    await exchange(bob, { put: [keyFor(admin, K1)] })
    await exchange(bob, { put: [keyFor(admin, K2)] })
    const both = await exchange(admin, { want: [asked(bob, K1), asked(bob, K2)] })
    expect(both.pairKeys.map((k) => k.keyId).sort()).toEqual([K1, K2])

    await exchange(bob, { put: [keyFor(admin, K3)] })
    const later = await exchange(admin, { want: [asked(bob, K1), asked(bob, K2), asked(bob, K3)] })
    expect(later.pairKeys.map((k) => k.keyId).sort()).toEqual([K2, K3])
  })

  it('the same key sent again, as after a lost answer → replaces it, and the one before stays', async () => {
    await exchange(bob, { put: [keyFor(admin, K1)] })
    await exchange(bob, { put: [keyFor(admin, K2)] })
    await exchange(bob, { put: [{ ...keyFor(admin, K2), ciphertext: 'again' }] })
    const kept = await exchange(admin, { want: [asked(bob, K1), asked(bob, K2)] })
    expect(kept.pairKeys.map((k) => `${k.keyId}:${k.ciphertext}`).sort()).toEqual([
      `${K1}:${keyFor(admin, K1).ciphertext}`,
      `${K2}:again`,
    ])
  })

  it('two for the same member in one request → the last one counts', async () => {
    await exchange(bob, { put: [keyFor(admin, K1), keyFor(admin, K2)] })
    const record = JSON.parse(
      (await test.store.get(`pairkey/${groupId}/${bob.id}/${admin.id}`)) ?? '{}',
    )
    expect(record.latest.keyId).toBe(K2)
    expect(record.previous).toBeUndefined()
  })

  it('keys for oneself or for strangers → not stored', async () => {
    await exchange(bob, { put: [keyFor(bob), keyFor(createDevice()), keyFor(admin)] })
    expect(await test.store.list('pairkey/')).toEqual([`pairkey/${groupId}/${bob.id}/${admin.id}`])
  })

  it('asking for a key never sent, from oneself, or from a stranger → nothing; asking twice → once', async () => {
    await exchange(bob, { put: [keyFor(admin), keyFor(bob)] })
    expect((await exchange(admin, { want: [asked(bob, K2)] })).pairKeys).toEqual([])
    expect((await exchange(admin, { want: [asked(carol)] })).pairKeys).toEqual([])
    expect((await exchange(bob, { want: [asked(bob)] })).pairKeys).toEqual([])
    expect((await exchange(admin, { want: [asked(createDevice())] })).pairKeys).toEqual([])
    expect((await exchange(admin, { want: [asked(bob), asked(bob)] })).pairKeys).toHaveLength(1)
  })

  it('a member asks for what another was sent → nothing: each reads only what was sent to them', async () => {
    await exchange(bob, { put: [keyFor(admin)] })
    expect((await exchange(carol, { want: [asked(bob)] })).pairKeys).toEqual([])
  })

  it('a stored record that no longer reads → treated as none, and the next key replaces it', async () => {
    const key = `pairkey/${groupId}/${bob.id}/${admin.id}`
    await test.store.set(key, 'not json')
    expect((await exchange(admin, { want: [asked(bob)] })).pairKeys).toEqual([])
    await test.store.set(key, '{"latest":7}')
    expect((await exchange(admin, { want: [asked(bob)] })).pairKeys).toEqual([])
    await exchange(bob, { put: [keyFor(admin)] })
    expect((await exchange(admin, { want: [asked(bob)] })).pairKeys).toHaveLength(1)
  })

  it('a device outside the group → refused', async () => {
    await expect(exchange(createDevice(), {})).rejects.toMatchObject({ code: 'not_a_member' })
  })

  it('a malformed request, or a key longer than one can be → bad request', async () => {
    const path = `/v2/groups/${groupId}/pair-keys`
    expect((await test.raw(bob, 'POST', path, '{"put":1}')).status).toBe(400)
    const long = { ...keyFor(admin), ciphertext: 'a'.repeat(MAX_PAIR_KEY_CIPHERTEXT_LENGTH + 1) }
    const body = JSON.stringify({ put: [long], want: [] })
    expect((await test.raw(bob, 'POST', path, body)).status).toBe(400)
  })

  it('a member removed from the roster → keys from them and to them deleted; the rest kept', async () => {
    const group = await createGroupWith(test, 2)
    const [stays = createDevice(), goes = createDevice()] = group.members
    const ofGroup = (device: Device, request: Partial<PairKeyRequest>) =>
      exchange(device, request, group.groupId)
    await ofGroup(stays, { put: [keyFor(group.admin), keyFor(goes)] })
    await ofGroup(goes, { put: [keyFor(group.admin), keyFor(stays)] })
    await ofGroup(group.admin, { put: [keyFor(stays), keyFor(goes)] })
    // Written into the member list, the one who stays; the invite the other joined with, gone.
    const written = { id: stays.id, keys: stays.keys, canSee: 'everyone' as const }
    const members = [...group.roster.members, written]
    const without = { ...group.roster, version: group.roster.version + 1, members, invites: [] }
    await test.connect(group.admin).replaceRoster(group.groupId, signRoster(without, group.admin))
    expect([...(await test.store.list(`pairkey/${group.groupId}/`))].sort()).toEqual(
      [
        `pairkey/${group.groupId}/${stays.id}/${group.admin.id}`,
        `pairkey/${group.groupId}/${group.admin.id}/${stays.id}`,
      ].sort(),
    )
  })

  it('the group deleted → every pair key in it deleted', async () => {
    await exchange(bob, { put: [keyFor(admin), keyFor(carol)] })
    await test.connect(admin).deleteGroup(groupId)
    expect(await test.store.list('pairkey/')).toEqual([])
  })
})
