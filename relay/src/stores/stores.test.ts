import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RelayStore } from '../store'
import { createFileStore } from './file.store'
import { createMemoryStore } from './memory.store'

let directory: string
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'fff-relay-'))
})
afterAll(async () => {
  await rm(directory, { recursive: true, force: true })
})

const stores: [string, () => Promise<RelayStore>][] = [
  ['memory store', async () => createMemoryStore()],
  ['file store', () => createFileStore(join(directory, String(Math.random())))],
]

describe.each(stores)('%s', (_name, create) => {
  it('get → missing key → null', async () => {
    expect(await (await create()).get('group/none')).toBeNull()
  })

  it('set then get → returns the value, and overwrites', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    await store.set('group/a', 'two')
    expect(await store.get('group/a')).toBe('two')
  })

  it('delete → removes the key and tolerates a missing one', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    await store.delete('group/a')
    await store.delete('group/a')
    expect(await store.get('group/a')).toBeNull()
  })

  it('list → returns only keys under the prefix, slashes intact', async () => {
    const store = await create()
    await store.set('group/a', '1')
    await store.set('outbox/a/key_-1', '2')
    await store.set('outbox/b/key_-2', '3')
    expect([...(await store.list('outbox/a/'))]).toEqual(['outbox/a/key_-1'])
    expect([...(await store.list('outbox/'))].sort()).toEqual([
      'outbox/a/key_-1',
      'outbox/b/key_-2',
    ])
  })

  it('read → the value and a mark of it; nothing stored → neither', async () => {
    const store = await create()
    expect(await store.read('group/a')).toEqual({ value: null, mark: null })
    await store.set('group/a', 'one')
    const reading = await store.read('group/a')
    expect(reading.value).toBe('one')
    expect(reading.mark).not.toBeNull()
  })

  it('setIfUnchanged → writes over what was read, and not over what came since', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    const { mark } = await store.read('group/a')

    expect(await store.setIfUnchanged('group/a', 'two', mark)).toBe(true)
    // The same mark again: the value it was read with is gone.
    expect(await store.setIfUnchanged('group/a', 'three', mark)).toBe(false)
    expect(await store.get('group/a')).toBe('two')
  })

  it('setIfUnchanged with no mark → writes only where nothing is stored', async () => {
    const store = await create()
    expect(await store.setIfUnchanged('group/a', 'one', null)).toBe(true)
    expect(await store.setIfUnchanged('group/a', 'two', null)).toBe(false)
    expect(await store.get('group/a')).toBe('one')
  })

  it('setIfUnchanged with a mark, the value since deleted → does not write', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    const { mark } = await store.read('group/a')
    await store.delete('group/a')
    expect(await store.setIfUnchanged('group/a', 'two', mark)).toBe(false)
    expect(await store.get('group/a')).toBeNull()
  })

  it('a delete asked for while a conditional write is under way → the key ends up deleted', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    const { mark } = await store.read('group/a')

    const [wrote] = await Promise.all([
      store.setIfUnchanged('group/a', 'two', mark),
      store.delete('group/a'),
    ])

    // The write was asked for first and took its turn; the delete then removed what it wrote.
    expect(wrote).toBe(true)
    expect(await store.get('group/a')).toBeNull()
  })

  it('a conditional write asked for behind a delete → finds nothing to replace, and does not write', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    const { mark } = await store.read('group/a')

    const [, wrote] = await Promise.all([
      store.delete('group/a'),
      store.setIfUnchanged('group/a', 'two', mark),
    ])

    expect(wrote).toBe(false)
    expect(await store.get('group/a')).toBeNull()
  })

  it('a plain write and a conditional one at once → they do not cross', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    const { mark } = await store.read('group/a')

    const [, wrote] = await Promise.all([
      store.set('group/a', 'plain'),
      store.setIfUnchanged('group/a', 'conditional', mark),
    ])

    expect(wrote).toBe(false)
    expect(await store.get('group/a')).toBe('plain')
  })

  it('two writes at once over the same reading → one writes, the other does not', async () => {
    const store = await create()
    await store.set('group/a', 'one')
    const { mark } = await store.read('group/a')

    const wrote = await Promise.all([
      store.setIfUnchanged('group/a', 'from-bob', mark),
      store.setIfUnchanged('group/a', 'from-carol', mark),
    ])

    expect(wrote.filter(Boolean)).toHaveLength(1)
    expect(await store.get('group/a')).toBe(wrote[0] ? 'from-bob' : 'from-carol')
  })
})

describe('file store', () => {
  it('get → a path that cannot be read → throws rather than reporting missing', async () => {
    const store = await createFileStore(join(directory, 'unreadable'))
    await expect(store.get('x'.repeat(300))).rejects.toThrow()
  })

  it('setIfUnchanged that fails → tells its caller, and the next write to that key still runs', async () => {
    const store = await createFileStore(join(directory, 'failing'))
    const key = 'x'.repeat(300)
    await expect(store.setIfUnchanged(key, 'one', null)).rejects.toThrow()
    await expect(store.setIfUnchanged(key, 'two', null)).rejects.toThrow()
    expect(await store.setIfUnchanged('group/a', 'one', null)).toBe(true)
  })
})
