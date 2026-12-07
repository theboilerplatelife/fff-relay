import { DEFAULT_IDLE_DAYS, dayOf, removeIdleGroups } from './idle'
import {
  createDevice,
  createGroupWith,
  createTestRelay,
  newGroupRoster,
  signRoster,
} from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

/** The pair key every stand-in box here names. */
const KEY_ID = 'k'.repeat(22)

const HOURS_PER_DAY = 24
const nothing = { have: null, put: [], drop: [] }
const profile = (to: string) => ({
  have: null,
  put: [{ kind: 'profile' as const, boxes: [{ to, keyId: KEY_ID, ciphertext: 'box' }] }],
  drop: [],
})

const recordOf = async (test: TestRelay, groupId: string) =>
  JSON.parse((await test.store.get(`group/${groupId}`)) ?? 'null') as {
    lastUsedOn?: string
    createdAt: string
  } | null
const groupsOn = async (test: TestRelay) => (await test.store.list('group/')).length
const days = (test: TestRelay, count: number) => test.advanceHours(count * HOURS_PER_DAY)
const idleRelay = (maxGroups = 5, idleDays = DEFAULT_IDLE_DAYS) =>
  createTestRelay(maxGroups, null, undefined, idleDays)

/**
 * Makes the relay one that held this group before it kept the day: the record has none, and
 * the relay has never looked for idle groups.
 */
async function asStoredBefore(test: TestRelay, groupId: string) {
  const { lastUsedOn: _day, ...record } = (await recordOf(test, groupId)) ?? {}
  await test.store.set(`group/${groupId}`, JSON.stringify(record))
  await test.store.delete('idle/swept')
}

describe('relay → the day a group was last used', () => {
  let test: TestRelay
  let admin: Device
  let bob: Device
  let groupId: string

  beforeEach(async () => {
    test = idleRelay()
    const group = await createGroupWith(test, 1)
    admin = group.admin
    bob = group.members[0] ?? createDevice()
    groupId = group.groupId
  })

  it('a new group → used the day it was made: a date, and no time', async () => {
    expect((await recordOf(test, groupId))?.lastUsedOn).toBe('2026-11-29')
    expect(dayOf(test.now())).toBe('2026-11-29')
  })

  it('a member connects on a later day → that day is noted', async () => {
    days(test, 3)
    await test.connect(bob).sync(groupId, nothing)
    expect((await recordOf(test, groupId))?.lastUsedOn).toBe('2026-12-02')
  })

  it('more connections the same day → the record is written once', async () => {
    days(test, 1)
    await test.connect(bob).sync(groupId, nothing)
    const write = jest.spyOn(test.store, 'setIfUnchanged')
    await test.connect(admin).sync(groupId, nothing)
    await test.connect(bob).sync(groupId, nothing)
    expect(write).not.toHaveBeenCalled()
  })

  it('someone outside the group → notes nothing', async () => {
    days(test, 3)
    await expect(test.connect(createDevice()).sync(groupId, nothing)).rejects.toMatchObject({
      code: 'not_a_member',
    })
    expect((await recordOf(test, groupId))?.lastUsedOn).toBe('2026-11-29')
  })

  it('what a phone is handed never carries the day', async () => {
    days(test, 1)
    const answer = await test.connect(bob).sync(groupId, nothing)
    expect(JSON.stringify(answer)).not.toContain('lastUsedOn')
  })

  it('the day cannot be noted → the sync still answers, and the next one notes it', async () => {
    days(test, 2)
    const write = jest
      .spyOn(test.store, 'setIfUnchanged')
      .mockRejectedValueOnce(new Error('store down'))
    await test.connect(bob).sync(groupId, profile(admin.id))
    expect((await recordOf(test, groupId))?.lastUsedOn).toBe('2026-11-29')

    write.mockRestore()
    const answer = await test.connect(admin).sync(groupId, nothing)
    expect(answer.inbox).toHaveLength(1)
    expect((await recordOf(test, groupId))?.lastUsedOn).toBe('2026-12-01')
  })
})

describe('relay → removing groups nobody uses', () => {
  let test: TestRelay
  let used: Awaited<ReturnType<typeof createGroupWith>>
  let idle: Awaited<ReturnType<typeof createGroupWith>>

  beforeEach(async () => {
    test = idleRelay()
    used = await createGroupWith(test, 1)
    idle = await createGroupWith(test, 1)
    const member = idle.members[0] ?? createDevice()
    await test.connect(member).sync(idle.groupId, profile(idle.admin.id))
    const pairKey = { to: idle.admin.id, keyId: 'k'.repeat(22), ciphertext: 'key' }
    await test.connect(member).pairKeys(idle.groupId, { put: [pairKey], want: [] })
  })

  /** A member of the group in use connects, which is what sets the relay looking. */
  const connect = () => test.connect(used.admin).sync(used.groupId, nothing)

  it('no phone of a group connected for the whole period → gone, with all the relay held for it', async () => {
    days(test, DEFAULT_IDLE_DAYS)
    await connect()
    expect(await groupsOn(test)).toBe(2)

    days(test, 1)
    await connect()

    expect(await recordOf(test, idle.groupId)).toBeNull()
    expect(await test.store.list(`outbox/${idle.groupId}/`)).toEqual([])
    expect(await test.store.list(`pairkey/${idle.groupId}/`)).toEqual([])
    expect(await recordOf(test, used.groupId)).not.toBeNull()
  })

  it('its phone comes back after that → told the group is gone', async () => {
    days(test, DEFAULT_IDLE_DAYS + 1)
    await connect()
    await expect(test.connect(idle.admin).sync(idle.groupId, nothing)).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('one phone connecting within the period → the group stays, counted again from that day', async () => {
    days(test, DEFAULT_IDLE_DAYS)
    await test.connect(idle.admin).sync(idle.groupId, nothing)
    days(test, DEFAULT_IDLE_DAYS)
    await connect()
    expect(await recordOf(test, idle.groupId)).not.toBeNull()

    days(test, 1)
    await connect()
    expect(await recordOf(test, idle.groupId)).toBeNull()
  })

  it('a group stored before the relay kept the day → counted from the first day it looked, not from when it was made', async () => {
    await asStoredBefore(test, idle.groupId)
    days(test, 400)
    await connect()
    expect(await recordOf(test, idle.groupId)).not.toBeNull()

    days(test, DEFAULT_IDLE_DAYS)
    await connect()
    expect(await recordOf(test, idle.groupId)).not.toBeNull()

    days(test, 1)
    await connect()
    expect(await recordOf(test, idle.groupId)).toBeNull()
  })

  it('looks once a day, however many phones connect', async () => {
    days(test, DEFAULT_IDLE_DAYS + 1)
    await connect()
    const listed = jest.spyOn(test.store, 'list')
    const member = used.members[0] ?? createDevice()
    await test.connect(member).sync(used.groupId, nothing)
    await removeIdleGroups({ store: test.store, maxGroups: 5, idleDays: 90, now: test.now })
    expect(listed).not.toHaveBeenCalledWith('group/')
  })

  it('a group used between being found idle and being removed → left', async () => {
    days(test, DEFAULT_IDLE_DAYS + 1)
    const get = test.store.get.bind(test.store)
    let reads = 0
    // Its record reads idle the first time; by the second, one of its phones has connected.
    jest.spyOn(test.store, 'get').mockImplementation(async (key) => {
      const raw = await get(key)
      if (key !== `group/${idle.groupId}` || raw === null) return raw
      reads += 1
      return reads === 1 ? raw : JSON.stringify({ ...JSON.parse(raw), lastUsedOn: '2027-02-28' })
    })
    await removeIdleGroups({ store: test.store, maxGroups: 5, idleDays: 90, now: test.now })
    expect(reads).toBe(2)
    expect(await test.store.list('group/')).toContain(`group/${idle.groupId}`)
  })

  it('a record that does not read, or a note of its looking that does not → passed over, not fatal', async () => {
    days(test, DEFAULT_IDLE_DAYS + 1)
    await test.store.set('group/broken', '{not json')
    await test.store.set('group/odd', '{"roster":1}')
    await test.store.set('idle/swept', '{not json')
    await connect()
    expect(await recordOf(test, idle.groupId)).toBeNull()

    await test.store.set('idle/swept', '{"since":"yesterday"}')
    days(test, 1)
    await connect()
    expect(await test.store.get('idle/swept')).toBe('{"since":"2027-03-01","last":"2027-03-01"}')
  })

  it('a group that is gone by the time its record is read → passed over', async () => {
    days(test, DEFAULT_IDLE_DAYS + 1)
    const keys = await test.store.list('group/')
    jest.spyOn(test.store, 'list').mockResolvedValueOnce([...keys, 'group/deleted-meanwhile'])
    await removeIdleGroups({ store: test.store, maxGroups: 5, idleDays: 90, now: test.now })
    expect(await groupsOn(test)).toBe(0)
  })

  it('a phone comes back after the whole period and its day cannot be noted → its group is not removed under it', async () => {
    days(test, DEFAULT_IDLE_DAYS + 5)
    const write = jest.spyOn(test.store, 'setIfUnchanged')
    for (const failure of [
      () => write.mockRejectedValueOnce(new Error('store down')),
      // Another request changed the group in between: nothing is written.
      () => write.mockResolvedValueOnce(false),
    ]) {
      failure()
      await test.connect(idle.admin).sync(idle.groupId, profile(idle.admin.id))
      expect(await recordOf(test, idle.groupId)).not.toBeNull()
      expect(await test.store.get('idle/swept')).toContain('"last":"2026-11-29"')
    }

    write.mockRestore()
    await test.connect(idle.admin).sync(idle.groupId, nothing)
    expect((await recordOf(test, idle.groupId))?.lastUsedOn).toBe(dayOf(test.now()))
    // The group nobody came back to went with that look.
    expect(await recordOf(test, used.groupId)).toBeNull()
  })

  it('one group cannot be removed → the others still are, and it is tried again the next day', async () => {
    const relay = idleRelay()
    const active = await createGroupWith(relay, 0)
    const stuck = await createGroupWith(relay, 0)
    const gone = await createGroupWith(relay, 0)
    days(relay, DEFAULT_IDLE_DAYS + 1)
    const remove = relay.store.delete.bind(relay.store)
    const failing = jest.spyOn(relay.store, 'delete').mockImplementation((key) => {
      if (key === `group/${stuck.groupId}`) return Promise.reject(new Error('store down'))
      return remove(key)
    })

    await relay.connect(active.admin).sync(active.groupId, nothing)

    expect(await recordOf(relay, stuck.groupId)).not.toBeNull()
    expect(await recordOf(relay, gone.groupId)).toBeNull()
    expect(await relay.store.get('idle/swept')).toContain(`"last":"${dayOf(relay.now())}"`)

    failing.mockRestore()
    days(relay, 1)
    await relay.connect(active.admin).sync(active.groupId, nothing)
    expect(await recordOf(relay, stuck.groupId)).toBeNull()
  })

  it('the groups cannot be listed → the day is not noted as looked at, and the next request looks again', async () => {
    days(test, DEFAULT_IDLE_DAYS + 1)
    const context = { store: test.store, maxGroups: 5, idleDays: 90, now: test.now }
    jest.spyOn(test.store, 'list').mockRejectedValueOnce(new Error('store down'))
    await expect(removeIdleGroups(context)).rejects.toThrow('store down')
    expect(await test.store.get('idle/swept')).toContain('"last":"2026-11-29"')

    await removeIdleGroups(context)
    expect(await groupsOn(test)).toBe(0)
  })

  it('a new group is asked for and the look fails → the group is still made', async () => {
    days(test, DEFAULT_IDLE_DAYS + 1)
    jest.spyOn(test.store, 'list').mockRejectedValueOnce(new Error('store down'))
    const made = await createGroupWith(test, 0)
    expect(await recordOf(test, made.groupId)).not.toBeNull()
  })

  it('a relay with no period set, or none → removes nothing, ever', async () => {
    for (const never of [createTestRelay(), idleRelay(5, 0)]) {
      const group = await createGroupWith(never, 0)
      await createGroupWith(never, 0)
      days(never, 1000)
      await never.connect(group.admin).sync(group.groupId, nothing)
      expect(await groupsOn(never)).toBe(2)
      expect(await never.store.get('idle/swept')).toBeNull()
    }
  })

  it('a full relay asked for a new group → idle ones make room first', async () => {
    const full = idleRelay(2)
    await createGroupWith(full, 0)
    await createGroupWith(full, 0)
    const admin = createDevice()
    const { newGroupRoster, signRoster } =
      jest.requireActual<typeof import('./testing/harness')>('./testing/harness')
    const create = () =>
      full.connect(admin).createGroup(signRoster(newGroupRoster(admin, full.now()), admin))
    await expect(create()).rejects.toMatchObject({ code: 'relay_full' })

    days(full, DEFAULT_IDLE_DAYS + 1)
    await create()
    expect(await groupsOn(full)).toBe(1)
  })

  it('where the host lets work go on after the answer → the looking does not hold the answer up, and its failing fails nothing', async () => {
    const later: Promise<unknown>[] = []
    const deferred = createTestRelay(5, null, (work) => later.push(work), DEFAULT_IDLE_DAYS)
    const group = await createGroupWith(deferred, 0)
    const other = await createGroupWith(deferred, 0)
    days(deferred, DEFAULT_IDLE_DAYS + 1)
    jest.spyOn(deferred.store, 'list').mockRejectedValueOnce(new Error('store down'))

    await deferred.connect(group.admin).sync(group.groupId, nothing)

    expect(later).toHaveLength(1)
    await expect(Promise.all(later)).resolves.toEqual([undefined])
    expect(await recordOf(deferred, other.groupId)).not.toBeNull()
  })
})

// A relay that ran protocol v1 holds records of its own: member lists signed with Ed25519 alone,
// for members who are their keys. None reads as a group of protocol v2's.
describe('relay → records a relay on protocol v1 left', () => {
  let test: TestRelay
  let admin: Device
  let groupId: string

  /** The group's record made over as protocol v1 kept it: no ML-DSA-65 signature anywhere. */
  async function asProtocolV1(id: string, relay: TestRelay = test) {
    const record = JSON.parse((await relay.store.get(`group/${id}`)) ?? '{}') as {
      roster: { pqSignature?: string }
    }
    delete record.roster.pqSignature
    await relay.store.set(`group/${id}`, JSON.stringify(record))
  }

  beforeEach(async () => {
    test = idleRelay()
    const group = await createGroupWith(test, 1)
    admin = group.admin
    groupId = group.groupId
    await test.connect(group.members[0] ?? admin).sync(groupId, profile(admin.id))
    await asProtocolV1(groupId)
  })

  it('a request about such a group → told there is none: it is served to nobody', async () => {
    await expect(test.connect(admin).sync(groupId, nothing)).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('a record that is not even JSON → the same, and nothing crashes', async () => {
    await test.store.set(`group/${groupId}`, 'not json')
    await expect(test.connect(admin).sync(groupId, nothing)).rejects.toMatchObject({
      code: 'not_found',
    })
  })

  it('the next look for idle groups → removes it, with everything held for it, whatever its day', async () => {
    days(test, 1)
    await removeIdleGroups({ store: test.store, maxGroups: 5, idleDays: 90, now: test.now })
    expect(await test.store.list('')).toEqual(['idle/swept'])
  })

  it('a new group asked for on a relay full of them → they make room for it', async () => {
    const full = idleRelay(1)
    const old = await createGroupWith(full, 0)
    await asProtocolV1(old.groupId, full)
    await full.store.delete('idle/swept')
    const fresh = createDevice()
    const roster = newGroupRoster(fresh, full.now())
    await expect(full.connect(fresh).createGroup(signRoster(roster, fresh))).resolves.toMatchObject(
      {
        have: '1.0',
      },
    )
    expect(await groupsOn(full)).toBe(1)
  })

  it('a relay set to remove no idle group → keeps it, still served to nobody', async () => {
    await removeIdleGroups({ store: test.store, maxGroups: 5, idleDays: 0, now: test.now })
    expect(await groupsOn(test)).toBe(1)
  })
})
