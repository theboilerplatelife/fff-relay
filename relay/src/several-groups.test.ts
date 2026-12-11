import { REQUEST_HEADER, requestSigningPayload, rosterSchema } from '@domain/index'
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
const nothing = { have: null, put: [], drop: [] }
const locationFor = (to: string, ciphertext: string) => ({
  have: null,
  put: [{ kind: 'location' as const, boxes: [{ to, keyId: KEY_ID, ciphertext }] }],
  drop: [],
})

let test: TestRelay
/** Ada runs the family, Cy the friends; Bo's one phone is in both. */
let ada: Device
let cy: Device
let bo: Device
let family: string
let friends: string

beforeEach(async () => {
  test = createTestRelay()
  const made = await createGroupWith(test, 1)
  ada = made.admin
  bo = made.members[0] ?? createDevice()
  family = made.groupId
  cy = createDevice()
  let roster = newGroupRoster(cy, test.now())
  friends = roster.groupId
  await test.connect(cy).createGroup(signRoster(roster, cy))
  const invited = addInvite(roster, test.now())
  roster = invited.roster
  await test.connect(cy).replaceRoster(friends, signRoster(roster, cy))
  await test.connect(bo).join(friends, signAdmission(roster, invited.inviteSeed, bo, test.now()))
})

describe('relay → one phone in two groups', () => {
  it('admitted to both, as the same member: one id, one set of keys', async () => {
    for (const groupId of [family, friends]) {
      const answer = await test.connect(bo).sync(groupId, nothing)
      expect(answer.group?.admissions.some((a) => a.payload.includes(bo.id))).toBe(true)
    }
  })

  it('a box put in one group → in that group’s inbox alone', async () => {
    await test.connect(ada).sync(family, locationFor(bo.id, 'fromFamily'))
    expect((await test.connect(bo).sync(friends, nothing)).inbox).toEqual([])
    const inbox = (await test.connect(bo).sync(family, nothing)).inbox
    expect(inbox.map((box) => box.ciphertext)).toEqual(['fromFamily'])
  })

  it('removed from one group → still in the other', async () => {
    const answer = await test.connect(ada).sync(family, nothing)
    if (!answer.group) throw new Error('the family is there')
    // Bo was let in by an invite not yet written into the member list: canceling it drops him.
    const roster = rosterSchema.parse(JSON.parse(answer.group.roster.payload))
    const without = { ...roster, version: roster.version + 1, invites: [] }
    await test.connect(ada).replaceRoster(family, signRoster(without, ada))
    await expect(test.connect(bo).sync(family, nothing)).rejects.toMatchObject({
      code: 'not_a_member',
    })
    await expect(test.connect(bo).sync(friends, nothing)).resolves.toBeDefined()
  })

  it('a request signed for one group’s path → not taken for the other’s', async () => {
    const time = test.now().toISOString()
    const body = JSON.stringify(nothing)
    const signedFor = `/v2/groups/${family}/sync`
    const payload = requestSigningPayload({
      method: 'POST',
      path: signedFor,
      time,
      bodyHash: crypto.hash(body),
    })
    const headers = {
      [REQUEST_HEADER.member]: bo.id,
      [REQUEST_HEADER.time]: time,
      [REQUEST_HEADER.signature]: crypto.sign('request', payload, bo.seed).signature,
    }
    const replayed = await test.raw(bo, 'POST', `/v2/groups/${friends}/sync`, body, headers)
    expect(replayed.status).toBe(403)
    const meant = await test.raw(bo, 'POST', signedFor, body, headers)
    expect(meant.status).toBe(200)
  })
})
