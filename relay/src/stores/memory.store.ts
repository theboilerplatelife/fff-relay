import type { RelayStore } from '../store'

/** Keeps everything in memory. For tests and local experiments only. */
export function createMemoryStore(): RelayStore {
  const values = new Map<string, string>()
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value)
    },
    delete: async (key) => {
      values.delete(key)
    },
    list: async (prefix) => [...values.keys()].filter((key) => key.startsWith(prefix)),
    // The mark is the value itself: nothing runs between the comparison and the write.
    read: async (key) => {
      const value = values.get(key) ?? null
      return { value, mark: value }
    },
    setIfUnchanged: async (key, value, mark) => {
      if ((values.get(key) ?? null) !== mark) return false
      values.set(key, value)
      return true
    },
  }
}
