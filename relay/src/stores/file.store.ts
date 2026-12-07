import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RelayStore } from '../store'

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * Stores each value as one file in a directory. For self-hosted relays, one relay process to a
 * directory: every write and delete of a key takes its turn inside this process, which a second
 * process on the same files would know nothing of.
 */
export async function createFileStore(directory: string): Promise<RelayStore> {
  await mkdir(directory, { recursive: true })
  const pathOf = (key: string) => join(directory, encodeURIComponent(key))
  /** For each key being changed, the last change asked for: the next waits for it. */
  const turns = new Map<string, Promise<unknown>>()

  /**
   * Runs `change` once every earlier change to `key` has finished. A conditional write reads and
   * then writes; a delete or another write let in between would be undone by it, and a group its
   * owner had just deleted would be written back.
   */
  function inTurn<T>(key: string, change: () => Promise<T>): Promise<T> {
    const run = (turns.get(key) ?? Promise.resolve()).then(change)
    // A change that fails is reported to its caller and must not hold up the next one.
    const settled = run.catch(() => undefined)
    turns.set(key, settled)
    void settled.then(() => {
      if (turns.get(key) === settled) turns.delete(key)
    })
    return run
  }

  async function readNow(key: string): Promise<string | null> {
    try {
      return await readFile(pathOf(key), 'utf8')
    } catch (error: unknown) {
      if (isMissing(error)) return null
      throw error
    }
  }

  async function writeNow(key: string, value: string): Promise<void> {
    const temporary = `${pathOf(key)}.${process.pid}.tmp`
    await writeFile(temporary, value, 'utf8')
    await rename(temporary, pathOf(key))
  }

  return {
    get: readNow,
    set: (key, value) => inTurn(key, () => writeNow(key, value)),
    delete: (key) => inTurn(key, () => rm(pathOf(key), { force: true })),
    async list(prefix) {
      const names = await readdir(directory)
      return names
        .filter((name) => !name.endsWith('.tmp'))
        .map((name) => decodeURIComponent(name))
        .filter((key) => key.startsWith(prefix))
    },
    // The mark is the value itself, compared again when it is this write's turn.
    async read(key) {
      const value = await readNow(key)
      return { value, mark: value }
    },
    setIfUnchanged: (key, value, mark) =>
      inTurn(key, async () => {
        if ((await readNow(key)) !== mark) return false
        await writeNow(key, value)
        return true
      }),
  }
}
