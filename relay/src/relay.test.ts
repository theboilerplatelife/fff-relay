import { MAX_BODY_LENGTH } from './relay'
import { MAX_ROSTERS_PER_CHARTER, signedBy } from '@domain/index'
import type { CanSee, HybridSigned, Roster } from '@domain/index'
import { RelayRequestError } from '@infrastructure/relay/relay.error'
import {
  addInvite,
  createDevice,
  createGroupWith,
  createTestRelay,
  crypto,
  newGroupRoster,
  signAdmission,
  signRoster,
} from './testing/harness'
import type { Device, TestRelay } from './testing/harness'

/** The pair key every stand-in box here names. */
const KEY_ID = 'k'.repeat(22)

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof RelayRequestError ? error.code : 'unexpected'),
  )

let test: TestRelay
beforeEach(() => {
  test = createTestRelay()
})

describe('relay → routing and authentication', () => {
  it('health → answers without a signature', async () => {
    const response = await test.relay({ method: 'GET', path: '/v2/health', headers: {}, body: '' })
    expect(JSON.parse(response.body)).toEqual({ ok: true, protocol: 3 })
    await expect(test.connect(createDevice()).checkHealth()).resolves.toBeUndefined()
  })

  it.each([
    ['GET', '/v2/nothing'],
    ['GET', '/v2/groups'],
    ['GET', '/v2/health/extra'],
    ['POST', `/v2/groups/${'g'.repeat(22)}/sync/extra`],
    ['POST', '/v2/groups/short-id/sync'],
    ['PATCH', `/v2/groups/${'g'.repeat(22)}`],
  ])('%s %s → not found', async (method, path) => {
    const response = await test.raw(createDevice(), method, path)
    expect(response.status).toBe(404)
  })

  it('request without signature headers → unauthorized', async () => {
    const response = await test.raw(createDevice(), 'POST', '/v2/groups', '{}', {})
    expect(response.status).toBe(401)
  })

  it('request signed too long ago → unauthorized', async () => {
    const device = createDevice()
    const stale = createTestRelay()
    const body = '{}'
    const payload = ['POST', '/v2/groups', '2026-11-29T09:00:00.000Z', crypto.hash(body)].join('\n')
    const response = await stale.raw(device, 'POST', '/v2/groups', body, {
      'x-fff-member': device.id,
      'x-fff-time': '2026-11-29T09:00:00.000Z',
      'x-fff-signature': crypto.sign('request', payload, device.seed).signature,
    })
    expect(JSON.parse(response.body).error).toMatch(/too far/)
    expect(response.status).toBe(401)
  })

  it('body changed after signing → told it is not a member, as anyone not proven is', async () => {
    const { admin, groupId } = await createGroupWith(test, 0)
    const path = `/v2/groups/${groupId}/sync`
    const time = test.now().toISOString()
    const payload = ['POST', path, time, crypto.hash('{"a":1}')].join('\n')
    const response = await test.raw(admin, 'POST', path, '{"a":2}', {
      'x-fff-member': admin.id,
      'x-fff-time': time,
      'x-fff-signature': crypto.sign('request', payload, admin.seed).signature,
    })
    expect(response.status).toBe(403)
    expect(JSON.parse(response.body)).toMatchObject({ code: 'not_a_member' })
  })

  it("a request naming a member it is not signed by → refused: the member's keys are the group's", async () => {
    const { admin, members, groupId } = await createGroupWith(test, 1)
    const bob = members[0] ?? createDevice()
    const path = `/v2/groups/${groupId}/sync`
    // Signed with a key of its own, or with the owner's, under Bob's id.
    for (const signer of [createDevice(), admin]) {
      const response = await test.raw({ ...signer, id: bob.id }, 'POST', path, '{}')
      expect(response.status).toBe(403)
      expect(JSON.parse(response.body)).toMatchObject({ code: 'not_a_member' })
    }
  })

  it('a member’s id under a signature not theirs, or an id the group does not list → the same answer', async () => {
    const { members, groupId } = await createGroupWith(test, 1)
    const bob = members[0] ?? createDevice()
    const path = `/v2/groups/${groupId}/sync`
    const listed = await test.raw({ ...createDevice(), id: bob.id }, 'POST', path, '{}')
    const unlisted = await test.raw(createDevice(), 'POST', path, '{}')
    expect(listed.status).toBe(403)
    expect(unlisted.status).toBe(listed.status)
    expect(unlisted.body).toBe(listed.body)
  })

  it('a request naming nobody in the group → told it is not a member', async () => {
    const { groupId } = await createGroupWith(test, 0)
    expect(await codeOf(test.connect(createDevice()).sync(groupId, emptySync))).toBe('not_a_member')
  })

  it.each([
    ['GET', '/v1/health'],
    ['POST', `/v1/groups/${'g'.repeat(22)}/sync`],
    ['POST', '/.netlify/functions/relay/v1/groups'],
  ])('%s %s, from a build on protocol v1 → gone, telling it to update', async (method, path) => {
    const response = await test.relay({ method, path, headers: {}, body: '' })
    expect(response.status).toBe(410)
    expect(JSON.parse(response.body)).toMatchObject({ code: 'update_required' })
  })

  it('body that is not JSON or is too large → bad request', async () => {
    const device = createDevice()
    expect((await test.raw(device, 'POST', '/v2/groups', 'nope')).status).toBe(400)
    const tooLarge = `"${'x'.repeat(MAX_BODY_LENGTH)}"`
    expect((await test.raw(device, 'POST', '/v2/groups', tooLarge)).status).toBe(400)
  })

  it('relay served under a path prefix → signatures still verify', async () => {
    const admin = createDevice()
    const roster = newGroupRoster(admin, test.now())
    const relay = test.connect(admin, 'https://relay.test/.netlify/functions/relay/')
    await expect(relay.createGroup(signRoster(roster, admin))).resolves.toMatchObject({
      have: '1.0',
    })
  })

  it('store failure → propagates so the host answers 500', async () => {
    test.store.list = async () => Promise.reject(new Error('disk on fire'))
    const admin = createDevice()
    const roster = signRoster(newGroupRoster(admin, test.now()), admin)
    expect(await codeOf(test.connect(admin).createGroup(roster))).toBe('internal')
  })

  it('OPTIONS preflight → allowed for browsers', async () => {
    const response = await test.fetch('https://relay.test/v2/groups', { method: 'OPTIONS' })
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(response.headers.get('access-control-allow-headers')).toBe(
      'content-type, x-fff-member, x-fff-time, x-fff-signature',
    )
  })
})

describe('relay → creating a group', () => {
  it('admin-signed first roster → group is created', async () => {
    const admin = createDevice()
    const signed = signRoster(newGroupRoster(admin, test.now()), admin)
    const created = await test.connect(admin).createGroup(signed)
    expect(created).toEqual({ have: '1.0', group: { roster: signed, admissions: [] } })
  })

  it('same group twice → conflict', async () => {
    const admin = createDevice()
    const signed = signRoster(newGroupRoster(admin, test.now()), admin)
    await test.connect(admin).createGroup(signed)
    expect(await codeOf(test.connect(admin).createGroup(signed))).toBe('conflict')
  })

  it('roster submitted by someone other than its admin → forbidden', async () => {
    const admin = createDevice()
    const signed = signRoster(newGroupRoster(admin, test.now()), admin)
    expect(await codeOf(test.connect(createDevice()).createGroup(signed))).toBe('forbidden')
  })

  it('a first list whose owner carries keys not their own → bad request', async () => {
    const admin = createDevice()
    const roster = newGroupRoster(admin, test.now())
    const other = createDevice()
    const swapped = {
      ...roster,
      members: [
        { ...roster.members[0], id: admin.id, keys: other.keys, canSee: 'everyone' as const },
      ],
    }
    expect(await codeOf(test.connect(admin).createGroup(signRoster(swapped, other)))).toBe(
      'bad_request',
    )
  })

  it("a first list sent with a request signed by keys other than its owner's → unauthorized", async () => {
    const admin = createDevice()
    const body = JSON.stringify({ roster: signRoster(newGroupRoster(admin, test.now()), admin) })
    const impostor = { ...createDevice(), id: admin.id }
    expect((await test.raw(impostor, 'POST', '/v2/groups', body)).status).toBe(401)
  })

  it('roster signed by the wrong key, or not a roster → bad request', async () => {
    const admin = createDevice()
    const forged = signRoster(newGroupRoster(admin, test.now()), createDevice())
    expect(await codeOf(test.connect(admin).createGroup(forged))).toBe('bad_request')
    const response = await test.raw(admin, 'POST', '/v2/groups', '{"roster":1}')
    expect(response.status).toBe(400)
  })

  it('first roster not at version 1 → bad request', async () => {
    const admin = createDevice()
    const roster = { ...newGroupRoster(admin, test.now()), version: 2 }
    expect(await codeOf(test.connect(admin).createGroup(signRoster(roster, admin)))).toBe(
      'bad_request',
    )
  })

  it('relay at its group limit → refuses new groups', async () => {
    const small = createTestRelay(1)
    await createGroupWith(small, 0)
    const admin = createDevice()
    const signed = signRoster(newGroupRoster(admin, small.now()), admin)
    expect(await codeOf(small.connect(admin).createGroup(signed))).toBe('relay_full')
  })
})

describe('relay → replacing the roster', () => {
  it('newer roster from the admin → stored', async () => {
    const { admin, roster } = await createGroupWith(test, 0)
    const next = addInvite(roster, test.now()).roster
    const result = await test.connect(admin).replaceRoster(roster.groupId, signRoster(next, admin))
    expect(result.have).toBe('2.0')
  })

  it('roster from a non-admin member → forbidden', async () => {
    const { members, roster } = await createGroupWith(test, 1)
    const member = members[0] ?? createDevice()
    const forged = signRoster({ ...roster, version: 9 }, member)
    expect(await codeOf(test.connect(member).replaceRoster(roster.groupId, forged))).toBe(
      'forbidden',
    )
  })

  it('roster at or below the stored version → stale', async () => {
    const { admin, roster } = await createGroupWith(test, 0)
    const same = signRoster(roster, admin)
    expect(await codeOf(test.connect(admin).replaceRoster(roster.groupId, same))).toBe(
      'stale_roster',
    )
  })

  it('roster for another group, malformed, or unknown group → rejected', async () => {
    const { admin, roster } = await createGroupWith(test, 0)
    const relay = test.connect(admin)
    const other = signRoster({ ...roster, groupId: crypto.randomId(), version: 2 }, admin)
    expect(await codeOf(relay.replaceRoster(roster.groupId, other))).toBe('bad_request')
    const path = `/v2/groups/${roster.groupId}/roster`
    expect((await test.raw(admin, 'PUT', path, '{}')).status).toBe(400)
    expect(await codeOf(relay.replaceRoster(crypto.randomId(), other))).toBe('not_found')
  })

  it('the same new group sent twice at once → stored once, the other told it exists', async () => {
    const admin = createDevice()
    const first = signRoster(newGroupRoster(admin, new Date()), admin)
    const read = test.store.read.bind(test.store)
    let ran = false
    test.store.read = async (key) => {
      const reading = await read(key)
      if (!ran && key.startsWith('group/')) {
        ran = true
        await test.connect(admin).createGroup(first)
      }
      return reading
    }
    expect(await codeOf(test.connect(admin).createGroup(first))).toBe('conflict')
  })

  it('a new group whose first list is of the second kind → refused', async () => {
    const admin = createDevice()
    const first = signedBy(newGroupRoster(admin, new Date()), admin.id, { version: 1 })
    expect(await codeOf(test.connect(admin).createGroup(signRoster(first, admin)))).toBe(
      'bad_request',
    )
  })

  it('admin removes a member → their stored boxes are deleted', async () => {
    const { admin, members, roster } = await createGroupWith(test, 1)
    const member = members[0] ?? createDevice()
    await test.connect(member).sync(roster.groupId, {
      have: null,
      put: [{ kind: 'profile', boxes: [{ to: admin.id, keyId: KEY_ID, ciphertext: 'abc' }] }],
      drop: [],
    })
    expect(await test.store.list('outbox/')).toHaveLength(1)

    const withoutMember = { ...roster, version: roster.version + 1, invites: [] }
    await test.connect(admin).replaceRoster(roster.groupId, signRoster(withoutMember, admin))

    expect(await test.store.list('outbox/')).toHaveLength(0)
    expect(await codeOf(test.connect(member).sync(roster.groupId, emptySync))).toBe('not_a_member')
  })

  it('admin writes an admitted member into the roster → admission is retired', async () => {
    const { admin, members, roster } = await createGroupWith(test, 1)
    const member = members[0] ?? createDevice()
    const folded = {
      ...roster,
      version: roster.version + 1,
      members: [
        ...roster.members,
        { id: member.id, keys: member.keys, canSee: 'everyone' as const },
      ],
      invites: [],
    }
    const result = await test
      .connect(admin)
      .replaceRoster(roster.groupId, signRoster(folded, admin))
    expect(result.group.admissions).toEqual([])
    expect(await codeOf(test.connect(member).sync(roster.groupId, emptySync))).toBe('ok')
  })
})

const emptySync = { have: null, put: [], drop: [] }

describe('relay → joining with an invite', () => {
  async function groupWithInvite(hoursValid = 48) {
    const { admin, roster: before } = await createGroupWith(test, 0)
    const { roster, inviteSeed } = addInvite(before, test.now(), hoursValid)
    await test.connect(admin).replaceRoster(roster.groupId, signRoster(roster, admin))
    return { admin, roster, inviteSeed }
  }

  it('device holding the invite secret → becomes a member', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const member = createDevice()
    const admission = signAdmission(roster, inviteSeed, member, test.now())
    const joined = await test.connect(member).join(roster.groupId, admission)
    expect(joined.have).toBe('2.1')
    expect(joined.group.admissions).toEqual([admission])
    expect(await codeOf(test.connect(member).sync(roster.groupId, emptySync))).toBe('ok')
  })

  it('same device joining again → succeeds without change', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const member = createDevice()
    const admission = signAdmission(roster, inviteSeed, member, test.now())
    await test.connect(member).join(roster.groupId, admission)
    const again = await test.connect(member).join(roster.groupId, admission)
    expect(again.group.admissions).toHaveLength(1)
  })

  it('second device reusing the invite → refused', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const first = createDevice()
    await test
      .connect(first)
      .join(roster.groupId, signAdmission(roster, inviteSeed, first, test.now()))
    const second = createDevice()
    const admission = signAdmission(roster, inviteSeed, second, test.now())
    expect(await codeOf(test.connect(second).join(roster.groupId, admission))).toBe('invite_used')
  })

  it('invite past its expiry → refused', async () => {
    const { roster, inviteSeed } = await groupWithInvite(1)
    test.advanceHours(2)
    const member = createDevice()
    const admission = signAdmission(roster, inviteSeed, member, test.now())
    expect(await codeOf(test.connect(member).join(roster.groupId, admission))).toBe(
      'invite_expired',
    )
  })

  it('admission dated far from the relay clock → refused', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const member = createDevice()
    const admission = signAdmission(roster, inviteSeed, member, test.now(), {
      admittedAt: '2026-11-29T08:00:00.000Z',
    })
    expect(await codeOf(test.connect(member).join(roster.groupId, admission))).toBe('bad_request')
  })

  it('admission signed with a secret the admin never issued → refused', async () => {
    const { roster } = await groupWithInvite()
    const member = createDevice()
    const admission = signAdmission(roster, crypto.generateSeed(), member, test.now())
    expect(await codeOf(test.connect(member).join(roster.groupId, admission))).toBe(
      'invite_invalid',
    )
  })

  it('admission with a forged signature or wrong shape → refused', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const member = createDevice()
    const real = signAdmission(roster, inviteSeed, member, test.now())
    // Signed with the joining phone's own seed, not the invite's.
    const forged = crypto.signHybrid('admission', real.payload, member.seed)
    expect(await codeOf(test.connect(member).join(roster.groupId, forged))).toBe('invite_invalid')
    const path = `/v2/groups/${roster.groupId}/join`
    expect((await test.raw(member, 'POST', path, '{}')).status).toBe(400)
  })

  it('an admission whose keys are not those of the member it names → refused', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const member = createDevice()
    const admission = signAdmission(roster, inviteSeed, member, test.now(), {
      keys: createDevice().keys,
    })
    expect(await codeOf(test.connect(member).join(roster.groupId, admission))).toBe(
      'invite_invalid',
    )
  })

  it('an admission presented with a request not signed by the keys it admits → unauthorized', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const member = createDevice()
    const admission = signAdmission(roster, inviteSeed, member, test.now())
    const impostor = { ...createDevice(), id: member.id }
    const path = `/v2/groups/${roster.groupId}/join`
    const response = await test.raw(impostor, 'POST', path, JSON.stringify({ admission }))
    expect(response.status).toBe(401)
  })

  it('admission presented by a different device → forbidden', async () => {
    const { roster, inviteSeed } = await groupWithInvite()
    const admission = signAdmission(roster, inviteSeed, createDevice(), test.now())
    expect(await codeOf(test.connect(createDevice()).join(roster.groupId, admission))).toBe(
      'forbidden',
    )
  })

  it('group already at 20 members → refused', async () => {
    const admin = createDevice()
    const base = newGroupRoster(admin, test.now())
    const filler = Array.from({ length: 19 }, () => {
      const { id, keys } = createDevice()
      return { id, keys, canSee: 'everyone' as const }
    })
    const invited = addInvite({ ...base, members: [...base.members, ...filler] }, test.now())
    await test.connect(admin).createGroup(signRoster(base, admin))
    await test.connect(admin).replaceRoster(base.groupId, signRoster(invited.roster, admin))
    const member = createDevice()
    const admission = signAdmission(invited.roster, invited.inviteSeed, member, test.now())
    expect(await codeOf(test.connect(member).join(base.groupId, admission))).toBe('group_full')
  })
})

describe('relay → deleting a group', () => {
  it('admin → removes the group and every stored box', async () => {
    const { admin, members, groupId } = await createGroupWith(test, 1)
    const member = members[0] ?? createDevice()
    await test.connect(member).sync(groupId, {
      have: null,
      put: [{ kind: 'profile', boxes: [{ to: admin.id, keyId: KEY_ID, ciphertext: 'abc' }] }],
      drop: [],
    })
    await test.connect(admin).deleteGroup(groupId)
    expect(await test.store.list('')).toEqual([])
    expect(await codeOf(test.connect(admin).sync(groupId, emptySync))).toBe('not_found')
  })

  it('non-admin member → forbidden', async () => {
    const { members, groupId } = await createGroupWith(test, 1)
    const member = members[0] ?? createDevice()
    expect(await codeOf(test.connect(member).deleteGroup(groupId))).toBe('forbidden')
  })
})

describe('a group with admins', () => {
  const emptySync = { have: null, put: [], drop: [] }
  let test: TestRelay
  let owner: Device
  let bob: Device
  let carol: Device
  let roster: Roster

  /**
   * The owner's list of admins, signed on top of the member list at `basedOn`: the one stored
   * before any admin was named, unless said. The owner sees everyone, unless said.
   */
  const charterOf = (
    version: number,
    admins: readonly Device[],
    basedOn = roster.version,
    ownerCanSee: CanSee = 'everyone',
  ) =>
    crypto.signHybrid(
      'charter',
      JSON.stringify({
        v: 4,
        groupId: roster.groupId,
        version,
        basedOn,
        ownerId: owner.id,
        issuedAt: new Date().toISOString(),
        admins: admins.map((a) => a.id),
        ownerCanSee,
      }),
      owner.seed,
    )
  type Change = Partial<Pick<Roster, 'members' | 'invites'>>
  /** The member list at `version`, signed by `signer` under the list of admins at `under`. */
  const listOf = (version: number, signer: Device, under: number, change: Change = {}) =>
    signRoster(signedBy({ ...roster, ...change, version }, signer.id, { version: under }), signer)
  const stored = async () => {
    const state = (await test.connect(owner).sync(roster.groupId, emptySync)).group
    return {
      roster: JSON.parse(state?.roster.payload ?? '{}'),
      charter: state?.charter ? JSON.parse(state.charter.payload) : null,
    }
  }

  beforeEach(async () => {
    test = createTestRelay()
    const group = await createGroupWith(test, 2)
    owner = group.admin
    bob = group.members[0] ?? createDevice()
    carol = group.members[1] ?? createDevice()
    // The owner has folded the two who joined into the member list itself.
    const members = [owner, bob, carol].map((d) => ({
      id: d.id,
      keys: d.keys,
      canSee: 'everyone' as const,
    }))
    const folded = { ...group.roster, members, invites: [], version: group.roster.version + 1 }
    await test.connect(owner).replaceRoster(folded.groupId, signRoster(folded, owner))
    roster = folded
  })

  it('the owner names an admin: a list of admins and a member list under it → both stored, and served', async () => {
    const version = roster.version + 1
    const response = await test
      .connect(owner)
      .replaceRoster(roster.groupId, listOf(version, owner, 1), charterOf(1, [bob]))

    expect(response.have).toBe(`1.${version}.0`)
    expect((await stored()).charter).toMatchObject({ version: 1, admins: [bob.id] })
    expect((await stored()).roster).toMatchObject({ signerId: owner.id, charterVersion: 1 })
  })

  it('a list of admins with a plain member list, or a member list under no list of admins → refused, nothing kept', async () => {
    const relay = test.connect(owner)
    const plain = signRoster({ ...roster, version: roster.version + 1 }, owner)
    expect(await codeOf(relay.replaceRoster(roster.groupId, plain, charterOf(1, [bob])))).toBe(
      'bad_request',
    )
    expect(await codeOf(relay.replaceRoster(roster.groupId, listOf(9, owner, 1)))).toBe(
      'bad_request',
    )
    expect((await stored()).charter).toBeNull()
    expect((await stored()).roster.version).toBe(roster.version)
  })

  describe('once Bob is an admin', () => {
    let version: number
    beforeEach(async () => {
      version = roster.version + 1
      await test
        .connect(owner)
        .replaceRoster(roster.groupId, listOf(version, owner, 1), charterOf(1, [bob]))
    })

    it('Bob signs the next member list → stored, with the list of admins kept beside it', async () => {
      const withoutCarol = { members: roster.members.filter((m) => m.id !== carol.id) }
      await test
        .connect(bob)
        .replaceRoster(roster.groupId, listOf(version + 1, bob, 1, withoutCarol))

      const state = await stored()
      expect(state.roster).toMatchObject({ signerId: bob.id, version: version + 1 })
      expect(state.roster.members.map((m: { id: string }) => m.id)).not.toContain(carol.id)
      expect(state.charter.version).toBe(1)
      expect(await codeOf(test.connect(carol).sync(roster.groupId, emptySync))).toBe('not_a_member')
    })

    it('a member the owner did not name signs one → refused', async () => {
      const relay = test.connect(carol)
      expect(await codeOf(relay.replaceRoster(roster.groupId, listOf(version + 1, carol, 1)))).toBe(
        'bad_request',
      )
    })

    it("Bob's list, sent by someone else → refused: a list is sent by the device that signed it", async () => {
      const bobs = listOf(version + 1, bob, 1)
      expect(await codeOf(test.connect(carol).replaceRoster(roster.groupId, bobs))).toBe(
        'forbidden',
      )
      expect(await codeOf(test.connect(owner).replaceRoster(roster.groupId, bobs))).toBe(
        'forbidden',
      )
    })

    it('Bob signs a list without the owner, or without himself → refused', async () => {
      const relay = test.connect(bob)
      for (const gone of [owner, bob]) {
        const without = { members: roster.members.filter((m) => m.id !== gone.id) }
        expect(
          await codeOf(relay.replaceRoster(roster.groupId, listOf(version + 1, bob, 1, without))),
        ).toBe('bad_request')
      }
    })

    it('two admins sign at the same version → the first is kept, the second is stale', async () => {
      await test.connect(owner).replaceRoster(roster.groupId, listOf(version + 1, owner, 1))
      expect(
        await codeOf(test.connect(bob).replaceRoster(roster.groupId, listOf(version + 1, bob, 1))),
      ).toBe('stale_roster')
      expect((await stored()).roster.signerId).toBe(owner.id)
    })

    it('Bob sends a list of admins of his own making → refused: only the owner signs one', async () => {
      const forged = crypto.signHybrid(
        'charter',
        JSON.stringify({
          v: 4,
          groupId: roster.groupId,
          version: 2,
          basedOn: version,
          ownerId: owner.id,
          issuedAt: new Date().toISOString(),
          admins: [bob.id],
          ownerCanSee: 'everyone',
        }),
        bob.seed,
      )
      expect(
        await codeOf(
          test.connect(bob).replaceRoster(roster.groupId, listOf(version + 1, bob, 2), forged),
        ),
      ).toBe('bad_request')
    })

    it('Bob cannot run the version out of reach: a list past what the list of admins allows is refused', async () => {
      const relay = test.connect(bob)
      const top = listOf(Number.MAX_SAFE_INTEGER, bob, 1)
      expect(await codeOf(relay.replaceRoster(roster.groupId, top))).toBe('bad_request')
      const past = listOf(roster.version + MAX_ROSTERS_PER_CHARTER + 1, bob, 1)
      expect(await codeOf(relay.replaceRoster(roster.groupId, past))).toBe('bad_request')
      expect((await stored()).roster.version).toBe(version)
    })

    it('nor in steps: the furthest he gets is the same, however many lists he signs on the way', async () => {
      const relay = test.connect(bob)
      const far = roster.version + MAX_ROSTERS_PER_CHARTER
      await relay.replaceRoster(roster.groupId, listOf(far - 1, bob, 1))
      await relay.replaceRoster(roster.groupId, listOf(far, bob, 1))

      expect(await codeOf(relay.replaceRoster(roster.groupId, listOf(far + 1, bob, 1)))).toBe(
        'bad_request',
      )
      expect(
        await codeOf(
          relay.replaceRoster(roster.groupId, listOf(far + MAX_ROSTERS_PER_CHARTER, bob, 1)),
        ),
      ).toBe('bad_request')
      expect((await stored()).roster.version).toBe(far)
    })

    it('Bob signs as far ahead as he may, then the owner un-names him → the owner still replaces it', async () => {
      const far = roster.version + MAX_ROSTERS_PER_CHARTER
      await test.connect(bob).replaceRoster(roster.groupId, listOf(far, bob, 1))

      await test
        .connect(owner)
        .replaceRoster(roster.groupId, listOf(far + 1, owner, 2), charterOf(2, [], far))

      const state = await stored()
      expect(state.charter).toMatchObject({ version: 2, admins: [] })
      expect(state.roster).toMatchObject({
        signerId: owner.id,
        version: far + 1,
        charterVersion: 2,
      })
      // And Bob, no longer named, cannot sign under the new list, nor bring the old one back.
      const relay = test.connect(bob)
      expect(await codeOf(relay.replaceRoster(roster.groupId, listOf(far + 2, bob, 2)))).toBe(
        'bad_request',
      )
      expect(
        await codeOf(
          relay.replaceRoster(roster.groupId, listOf(far + 2, bob, 1), charterOf(1, [bob])),
        ),
      ).toBe('bad_request')
    })

    it('a new list of admins signed on top of an older member list than the one stored → stale', async () => {
      // An admin removed Carol; the owner, not having read that, signs their own older list again.
      const withoutCarol = { members: roster.members.filter((m) => m.id !== carol.id) }
      await test
        .connect(bob)
        .replaceRoster(roster.groupId, listOf(version + 1, bob, 1, withoutCarol))

      // However high the member list sent with it: what counts is the one it was built on.
      for (const stale of [version + 1, version + 2, version + 50]) {
        expect(
          await codeOf(
            test
              .connect(owner)
              .replaceRoster(roster.groupId, listOf(stale, owner, 2), charterOf(2, [], version)),
          ),
        ).toBe('stale_roster')
      }
      // Nor with a member list that is not after the one it says it was built on.
      expect(
        await codeOf(
          test
            .connect(owner)
            .replaceRoster(
              roster.groupId,
              listOf(version + 1, owner, 2),
              charterOf(2, [], version + 1),
            ),
        ),
      ).toBe('bad_request')
      const state = await stored()
      expect(state.charter.version).toBe(1)
      expect(state.roster.members.map((m: { id: string }) => m.id)).not.toContain(carol.id)
    })

    it('a second list of admins at the version stored → stale, unless it says the same', async () => {
      const relay = test.connect(owner)
      const send = (charter: HybridSigned, at: number) =>
        relay.replaceRoster(roster.groupId, listOf(at, owner, 1), charter)
      // One the owner's phone signed and never knew to have been kept could name other admins.
      expect(await codeOf(send(charterOf(1, [bob, carol]), version + 1))).toBe('stale_roster')
      expect(await codeOf(send(charterOf(1, []), version + 1))).toBe('stale_roster')
      expect(await codeOf(send(charterOf(1, [bob], version), version + 1))).toBe('stale_roster')
      expect((await stored()).charter).toMatchObject({ version: 1, admins: [bob.id] })

      await send(charterOf(1, [bob]), version + 1)
      expect((await stored()).roster.version).toBe(version + 1)
    })

    it('the owner drops Bob from the member list while still naming him an admin → refused', async () => {
      const without = { members: roster.members.filter((m) => m.id !== bob.id) }
      expect(
        await codeOf(
          test.connect(owner).replaceRoster(roster.groupId, listOf(version + 1, owner, 1, without)),
        ),
      ).toBe('bad_request')
    })

    describe('whom the owner can see', () => {
      /** The member list's members, with the owner seeing `canSee`; Carol gone if said. */
      const ownerSeeing = (canSee: CanSee, withCarol = true) => ({
        members: roster.members
          .filter((m) => withCarol || m.id !== carol.id)
          .map((m) => (m.id === owner.id ? { ...m, canSee } : m)),
      })

      it('Bob signs a list that changes it → refused, nothing kept', async () => {
        const relay = test.connect(bob)
        for (const canSee of [[], [bob.id], [bob.id, carol.id]]) {
          const changed = listOf(version + 1, bob, 1, ownerSeeing(canSee))
          expect(await codeOf(relay.replaceRoster(roster.groupId, changed))).toBe('bad_request')
        }
        expect((await stored()).roster.version).toBe(version)
      })

      it('the owner signs a new list of admins saying so with the member list → both stored; Bob’s next must say the same', async () => {
        const seesBoth = ownerSeeing([bob.id, carol.id])
        await test
          .connect(owner)
          .replaceRoster(
            roster.groupId,
            listOf(version + 1, owner, 2, seesBoth),
            charterOf(2, [bob], version, [bob.id, carol.id]),
          )

        const state = await stored()
        expect(state.charter).toMatchObject({ version: 2, ownerCanSee: [bob.id, carol.id] })
        expect(state.roster.members[0]).toEqual({
          id: owner.id,
          keys: owner.keys,
          canSee: [bob.id, carol.id],
        })
        const relay = test.connect(bob)
        const back = listOf(version + 2, bob, 2, ownerSeeing('everyone'))
        expect(await codeOf(relay.replaceRoster(roster.groupId, back))).toBe('bad_request')
        await relay.replaceRoster(roster.groupId, listOf(version + 2, bob, 2, seesBoth))
        expect((await stored()).roster).toMatchObject({ signerId: bob.id, version: version + 2 })
      })

      it('Bob removes Carol, whom the owner’s list names → stored, with her gone from the owner’s entry', async () => {
        await test
          .connect(owner)
          .replaceRoster(
            roster.groupId,
            listOf(version + 1, owner, 2, ownerSeeing([bob.id, carol.id])),
            charterOf(2, [bob], version, [bob.id, carol.id]),
          )
        const relay = test.connect(bob)
        // Gone from the group but still named in the owner's entry: not what removing does.
        const stale = listOf(version + 2, bob, 2, ownerSeeing([bob.id, carol.id], false))
        expect(await codeOf(relay.replaceRoster(roster.groupId, stale))).toBe('bad_request')

        await relay.replaceRoster(
          roster.groupId,
          listOf(version + 2, bob, 2, ownerSeeing([bob.id], false)),
        )

        const state = await stored()
        expect(state.roster.members.map((m: { id: string }) => m.id)).toEqual([owner.id, bob.id])
        expect(state.charter.ownerCanSee).toEqual([bob.id, carol.id])
      })
    })

    /** Runs `meanwhile` once, between the next request's reading of the group and its write. */
    const between = (meanwhile: () => Promise<unknown>) => {
      const read = test.store.read.bind(test.store)
      let ran = false
      test.store.read = async (key) => {
        const reading = await read(key)
        if (!ran && key.startsWith('group/')) {
          ran = true
          await meanwhile()
        }
        return reading
      }
    }

    it("Bob's write is on its way when the owner un-names him → answered as stale, and the owner's lists stand", async () => {
      between(() =>
        test
          .connect(owner)
          .replaceRoster(roster.groupId, listOf(version + 1, owner, 2), charterOf(2, [], version)),
      )

      expect(
        await codeOf(test.connect(bob).replaceRoster(roster.groupId, listOf(version + 9, bob, 1))),
      ).toBe('stale_roster')

      const state = await stored()
      expect(state.charter).toMatchObject({ version: 2, admins: [] })
      expect(state.roster).toMatchObject({ signerId: owner.id, charterVersion: 2 })
    })

    it("the owner deletes the group while Bob's write is on its way → the group stays deleted", async () => {
      between(() => test.connect(owner).deleteGroup(roster.groupId))

      expect(
        await codeOf(test.connect(bob).replaceRoster(roster.groupId, listOf(version + 1, bob, 1))),
      ).toBe('stale_roster')
      expect(await codeOf(test.connect(owner).sync(roster.groupId, emptySync))).toBe('not_found')
      expect(await test.store.list('group/')).toHaveLength(0)
    })

    it('two admins send at the same moment → one is stored, the other is told it is stale', async () => {
      await test
        .connect(owner)
        .replaceRoster(
          roster.groupId,
          listOf(version + 1, owner, 2),
          charterOf(2, [bob, carol], version),
        )
      between(() =>
        test.connect(carol).replaceRoster(roster.groupId, listOf(version + 2, carol, 2)),
      )

      expect(
        await codeOf(test.connect(bob).replaceRoster(roster.groupId, listOf(version + 2, bob, 2))),
      ).toBe('stale_roster')
      expect((await stored()).roster.signerId).toBe(carol.id)
    })

    describe('and someone is joining with an invite', () => {
      let dee: Device
      let withInvite: Roster
      let admission: HybridSigned
      beforeEach(async () => {
        const made = addInvite(
          signedBy({ ...roster, version }, owner.id, { version: 1 }),
          test.now(),
        )
        withInvite = made.roster
        await test.connect(owner).replaceRoster(roster.groupId, signRoster(withInvite, owner))
        dee = createDevice()
        admission = signAdmission(withInvite, made.inviteSeed, dee, test.now())
      })

      it('the owner un-names Bob while the join is stored → the join lands on the new lists, not over them', async () => {
        const later = withInvite.version + 1
        const next = signedBy({ ...withInvite, version: later }, owner.id, { version: 2 })
        between(() =>
          test
            .connect(owner)
            .replaceRoster(
              roster.groupId,
              signRoster(next, owner),
              charterOf(2, [], withInvite.version),
            ),
        )

        const joined = await test.connect(dee).join(roster.groupId, admission)

        expect(joined.have).toBe(`2.${later}.1`)
        expect((await stored()).charter).toMatchObject({ version: 2, admins: [] })
      })

      it('the invite is withdrawn while the join is stored → refused, as against the new list', async () => {
        const next = signedBy(
          { ...withInvite, invites: [], version: withInvite.version + 1 },
          owner.id,
          {
            version: 1,
          },
        )
        between(() => test.connect(owner).replaceRoster(roster.groupId, signRoster(next, owner)))

        expect(await codeOf(test.connect(dee).join(roster.groupId, admission))).toBe(
          'invite_invalid',
        )
      })

      it('the group keeps changing under the join → told to try again, with nothing stored', async () => {
        test.store.setIfUnchanged = () => Promise.resolve(false)
        expect(await codeOf(test.connect(dee).join(roster.groupId, admission))).toBe('conflict')
      })
    })

    it('Bob tries to delete the group → refused: only the owner can', async () => {
      expect(await codeOf(test.connect(bob).deleteGroup(roster.groupId))).toBe('forbidden')
      await test.connect(owner).deleteGroup(roster.groupId)
      expect(await codeOf(test.connect(owner).sync(roster.groupId, emptySync))).toBe('not_found')
    })

    it('someone joins with an invite Bob made → the tag still names the list of admins', async () => {
      const made = addInvite(signedBy({ ...roster, version }, bob.id, { version: 1 }), test.now())
      const withInvite = made.roster
      await test.connect(bob).replaceRoster(roster.groupId, signRoster(withInvite, bob))
      const dee = createDevice()

      const joined = await test
        .connect(dee)
        .join(roster.groupId, signAdmission(withInvite, made.inviteSeed, dee, test.now()))

      expect(joined.have).toBe(`1.${withInvite.version}.1`)
      expect(joined.group.charter).toBeDefined()
    })
  })
})
